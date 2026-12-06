/**
 * 正式后端适配层（Gravity v0.3.0）
 *
 * 页面只认这里的形状，不直接碰 authApi：
 *   login({account,password})            → { token, user }
 *   register({username,email,phone,password}) → { user }
 *   check({username,email,phone})        → { [字段]: true=可用 }
 *   restore()                            → { token, user } | null
 *   logout()
 *   me()
 *   saveTags(labels) / savePublic(bool) / saveDiscover(bool) / saveNickname(name)
 *   radar(signal)                        → { nodes, demo, demoNotice, ttl }
 *
 * 与 mockApi 的区别：这里所有写操作都会真的落库，失败必须往上抛，
 * 页面据此回滚开关与标签，不能「本地成功、后端失败」地假装保存了。
 */

import { createAuthClient, AuthError, radarPollDelay } from './authApi.js';
import { getSession } from '../auth/session.js';
import { relTime } from '../utils.js';

/**
 * 后端 questions/answers → 页面渲染用的形状。
 *
 * 后端只有 title/body/answer_count/created_at/author_nickname，
 * 页面（Community.jsx）原本按 mock 的 tags/answers/ago/who 取名。
 * 这里一次映射到位，页面不用改，也不会因为 tags 是 undefined 而崩。
 */
function toQuestion(item) {
  return {
    id: item.id,
    title: item.title || '',
    body: item.body || item.title || '',
    author: item.author_nickname || '匿名',
    tags: Array.isArray(item.tags) ? item.tags : [],
    answers: Number(item.answer_count ?? 0),
    ago: relTime((Number(item.created_at) || 0) * 1000),
    createdAt: item.created_at || 0
  };
}

function toAnswer(item) {
  return {
    id: item.id,
    uid: item.author_uid,
    who: item.author_nickname || '匿名',
    body: item.body || ''
  };
}

/** 后端地址：只填 origin，不带 /api/v1。构建时用 VITE_API_BASE 注入 */
export const API_BASE = (import.meta.env.VITE_API_BASE || '').trim();

/**
 * 开发期允许留空：留空就走同源 /api/v1，由 vite.config.js 的代理转发到后端，
 * 这样本机调试不用纠结 CORS。打包产物没有代理，必须显式给出后端地址。
 */
const ALLOW_SAME_ORIGIN = Boolean(import.meta.env.DEV);

/** 后端资料 → 页面用户。昵称缺失时退回用户名，页面不显示空白 */
export function toUser(me) {
  if (!me || typeof me !== 'object') return null;
  const username = me.username || me.login || '';
  return {
    id: me.id ?? me.uid ?? username,
    username,
    nickname: me.nickname || username,
    email: me.email || '',
    phone: me.phone || '',
    tags: Array.isArray(me.tags) ? me.tags : [],
    public: me.public !== false,
    discover: me.discover !== false,
    createdAt: me.created_at || null
  };
}

export function createBackend({ baseUrl = API_BASE, onExpired = () => {} } = {}) {
  const base = String(baseUrl || '').trim();
  if (!base && !ALLOW_SAME_ORIGIN) {
    throw new Error(
      '缺少 VITE_API_BASE：live 模式必须给出后端地址，如 http://192.168.1.10:8000（只填 origin）'
    );
  }
  const client = createAuthClient({ baseUrl: base });

  /** 401 统一出口：通知 App 回登录页，同时把错误继续抛给调用方 */
  function guard(error) {
    if (error instanceof AuthError && error.status === 401) onExpired(error);
    throw error;
  }

  async function me() {
    try {
      return toUser(await client.me());
    } catch (error) {
      return guard(error);
    }
  }

  return {
    mode: 'live',
    baseUrl: client.baseUrl,
    pollDelay: radarPollDelay,

    async register({ username, email, phone, password }) {
      try {
        // 后端把空白可选字段当 null，别发空字符串过去
        const body = {
          username,
          password,
          ...(email ? { email } : {}),
          ...(phone ? { phone } : {})
        };
        const created = await client.register(body);
        return { user: toUser(created) };
      } catch (error) {
        return guard(error);
      }
    },

    async login({ account, password }) {
      try {
        await client.login(account, password);
      } catch (error) {
        return guard(error);
      }
      // 登录只回令牌，资料要再取一次；取不到也不影响「已登录」，用账号名兜底
      let user = null;
      try {
        user = toUser(await client.me());
      } catch {
        user = toUser({ username: account });
      }
      return { token: client.token(), user };
    },

    async check({ username, email, phone } = {}) {
      const fields = {};
      if (username) fields.username = username;
      if (email) fields.email = email;
      if (phone) fields.phone = phone;
      if (!Object.keys(fields).length) return {};
      return client.checkAvailability(fields);
    },

    async restore() {
      if (!client.token()) return null;
      try {
        const user = toUser(await client.me());
        return user ? { token: client.token(), user } : null;
      } catch (error) {
        if (error instanceof AuthError && error.status === 401) {
          // 公网多实例偶发 401：本地令牌没过期就保留，刷新后还能登录
          const current = client.token();
          if (current) {
            // 本地令牌还在，先用它维持登录；资料等下次成功再补
            const saved = getSession()?.user;
            return {
              token: current,
              user: {
                username: saved?.username || saved?.nickname || '我',
                nickname: saved?.nickname || saved?.username || '我',
                tags: saved?.tags || []
              }
            };
          }
          client.clear();
          return null;
        }
        throw error;
      }
    },

    async logout() {
      // 客户端已经把 401 当成功处理；网络失败会抛出来 —— 此时不能清本地凭证，
      // 否则「后端没收到，网页却显示已退出」，再进来会以为自己是匿名状态。
      await client.logout();
      client.clear();
    },

    me,

    async saveTags(labels) {
      // 后端按词表归一；这里只传归一后的中文标准词，最多 8 类
      try {
        await client.updateProfile({ tags: labels.slice(0, 8) });
      } catch (error) {
        return guard(error);
      }
      return me();
    },

    async savePublic(value) {
      try {
        await client.updateProfile({ public: Boolean(value) });
      } catch (error) {
        return guard(error);
      }
      return me();
    },

    async saveDiscover(value) {
      try {
        await client.consent(Boolean(value));
      } catch (error) {
        return guard(error);
      }
      return me();
    },

    async saveNickname(nickname) {
      try {
        await client.updateProfile({ nickname });
      } catch (error) {
        return guard(error);
      }
      return me();
    },

    /** 雷达：把后端的 demo / demo_notice / ttl 一并带出来，页面要如实标注 */
    async radar(signal) {
      try {
        const result = await client.radar(signal);
        return {
          nodes: result.nodes,
          demo: Boolean(result.demo),
          demoNotice: result.demo_notice || '',
          ttl: result.ttl_seconds
        };
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /** 书架讨论：列表 + 关键词（后端只分页，关键词本地过滤） */
    async questions(query = '', signal) {
      try {
        const items = await client.questions({ q: query }, signal);
        return (Array.isArray(items) ? items : []).map(toQuestion);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /**
     * 发一条问题。页面传的是纯文本，后端要的是 {title, body}：
     * 取首行 / 前 40 字作标题，全文作正文，避免「悄悄截断还不告诉人」。
     */
    async ask(text) {
      const raw = String(text || '').trim();
      if (!raw) throw new Error('先写点内容再发布吧。');
      const firstLine = raw.split(/\r?\n/)[0].trim() || raw;
      const title = firstLine.length > 40 ? `${firstLine.slice(0, 40)}…` : firstLine;
      try {
        return await client.ask({ title, body: raw });
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async answers(qid, signal) {
      try {
        const items = await client.answers(qid, signal);
        return (Array.isArray(items) ? items : []).map(toAnswer);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async answer(qid, body) {
      try {
        return await client.answer(qid, body);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /* ---------------- 好友 / 交流申请 ---------------- */

    /** 雷达节点 → 后端 contact-requests 的数字 uid */
    async createContact(person, message = '') {
      const uid = Number(person?.recipient_uid ?? person?.user_id ?? person?.uid);
      if (!Number.isFinite(uid) || uid < 1) {
        throw new Error('对方的用户编号无效，不能发送申请。');
      }
      try {
        return await client.createContact({ recipient_uid: uid, message });
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async contacts(direction = 'incoming', signal) {
      try {
        const items = await client.contacts(direction, { signal });
        return (Array.isArray(items) ? items : []).map((item) => ({
          id: item.id,
          userId: String(item.sender_uid || item.recipient_uid || ''),
          otherUid: Number(
            direction === 'incoming' ? item.sender_uid : item.recipient_uid
          ),
          nickname: (direction === 'incoming' ? item.sender_nickname : item.recipient_nickname) || '同学',
          message: item.message || '',
          status: item.status,
          revision: Number(item.revision) || 1,
          createdAt: (Number(item.created_at) || 0) * 1000,
          direction
        }));
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async updateContact(itemId, action, revision) {
      try {
        return await client.updateContact(itemId, action, revision);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /** 私聊：后端消息 → 页面消息结构 */
    async messages(peerUid, signal) {
      try {
        const items = await client.messages(peerUid, { signal });
        return (Array.isArray(items) ? items : []).map((item) => ({
          id: item.id,
          from: item.mine ? 'me' : 'peer',
          text: item.body || '',
          at: Number(item.created_at) * 1000 || Date.now()
        }));
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async sendMessage(peerUid, text) {
      try {
        const data = await client.sendMessage({ recipient_uid: peerUid, body: text });
        return {
          id: data?.id,
          from: 'me',
          text: data?.body ?? text,
          at: Number(data?.created_at) * 1000 || Date.now()
        };
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async markRead(peerUid) {
      try {
        await client.markRead(peerUid);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    async publicProfile(uid, signal) {
      const id = Number(uid);
      if (!Number.isFinite(id) || id < 1) throw new Error('用户编号无效。');
      try {
        return await client.publicProfile(id, signal);
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /** 找同学：返回页面搜索结果同款结构，联系方式已由后端脱敏 */
    async searchUsers(keyword, { by = 'username', signal } = {}) {
      const text = String(keyword || '').trim();
      if (!text) return { users: [], method: 'server' };
      const digits = text.replace(/[\s-]/g, '');
      const inferredBy = by === 'username' && digits.length >= 7 && /^\d[\d\s-]+$/.test(text)
        ? 'phone'
        : by === 'username' && text.includes('@') ? 'email' : by;
      try {
        const items = await client.searchUsers(text, inferredBy, { signal });
        const users = items.map((item) => ({
          userId: String(item.uid ?? item.userId),
          uid: Number(item.uid ?? item.userId),
          username: item.username || '',
          nickname: item.nickname || item.username || '',
          department: item.department || '',
          note: item.note || '',
          emailMasked: item.maskedEmail || '',
          phoneMasked: item.maskedPhone || '',
          matchedBy: inferredBy === 'phone' ? '手机号匹配'
            : inferredBy === 'email' ? '邮箱匹配'
              : inferredBy === 'nickname' ? '昵称匹配' : '用户名匹配',
          score: 3,
          friend: false,
          pending: false,
          incoming: false
        }));
        return { users, method: 'server' };
      } catch (error) {
        if (error instanceof AuthError) return guard(error);
        throw error;
      }
    },

    /** 保存名片：只提交页面真正改过的字段，其余留给后端保持原值 */
    async saveProfile(patch = {}) {
      const body = {};
      if (patch.nickname !== undefined) body.nickname = patch.nickname;
      if (Array.isArray(patch.tags)) body.tags = patch.tags.slice(0, 8);
      if (patch.public !== undefined) body.public = Boolean(patch.public);
      if (!Object.keys(body).length) return me();
      try {
        await client.updateProfile(body);
      } catch (error) {
        return guard(error);
      }
      return me();
    },

    /**
     * 检索台：后端目前没有独立的 AI 检索接口（模型接口待冻结），
     * 先用「书架问题」做关键词检索，返回页面能直接渲染的 [{mark, text}]。
     * 查不到就给一条说明，而不是抛出网络错误吓人。
     */
    async search(query) {
      const kw = String(query || '').trim();
      let items = [];
      try {
        items = (await client.questions({ q: kw }, undefined)).map(toQuestion);
      } catch (error) {
        if (error instanceof AuthError && error.status === 401) return guard(error);
        items = [];
      }
      if (!items.length) {
        return [
          { mark: '—', text: '书架上还没有和这个问题相关的内容。换个说法，或先把它发布成一个问题。' }
        ];
      }
      return items.slice(0, 8).map((item, i) => ({
        mark: String(i + 1).padStart(2, '0'),
        text: `${item.title || item.body || '（无标题）'} · ${item.author}`
      }));
    }
  };
}
