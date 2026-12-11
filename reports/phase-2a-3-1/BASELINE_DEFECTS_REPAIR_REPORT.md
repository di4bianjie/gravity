# Gravity PR #7 六项基线缺陷修复验收报告

## 目标与基线

修复 PR #7 在原 143 项 Python 用例中复现的六项后端基线缺陷。在独立本地分支 `fix/pr7-baseline-defects-20261211` 验收。

- [PR #7](https://github.com/di4bianjie/gravity/pull/7) 的源分支为 `zhumohan632-rgb:feat/gravity-integration-20261209`，验证基线为 `854b5b5fcd57729f21d63b146483026e601b3c49`。
- 目标 `di4bianjie:main` 为 `cbe7afd9b9625f82b0b71e99c0f845ac36cd15a8`。Fetch 结果表明主分支是 PR 基线的祖先，PR 领先 6 个提交。修复分支直接从 PR 基线创建。
- 代码与测试提交为 `3e1260bd4c80b568853476acb2f36e85bbd0aa8b`。原提交的全量结果为 137/143，见 [原归集验证记录](CONSOLIDATION_VERIFICATION.md)。

## 缺陷复现与根因

| 原用例 | 修复前表现 | 根因 | 修复后专项（Windows / Ubuntu） |
| --- | --- | --- | --- |
| `test_logout_revokes_only_current_session` | 第二次登录抛出 `UNIQUE constraint failed: logins.digest` | `security.sign_in()` 用账户资料和秒级到期时间确定性签名。同一账户在固定测试时钟下再次登录，会生成相同令牌和摘要。 | PASS / PASS |
| `test_register_login_and_profile_contract` | 注册、登录及资料读取后再次登录发生摘要冲突 | 再次登录共用同一个确定性令牌生成函数。 | PASS / PASS |
| `test_restart_preserves_account_and_hashes_not_plaintext` | 应用重启后重新登录发生摘要冲突 | 第一次登录的摘要仍在 SQLite。重启后的实例用相同输入生成同一个摘要。 | PASS / PASS |
| `test_expiry_at_exact_boundary` | 第 3600 秒访问 `/api/v1/me` 得到 200 | 默认会话期限改成了 30 天。即使调整默认值，旧签名认证路径仍有独立的过期分支，可能与数据库中的到期记录不一致。 | PASS / PASS |
| `test_logout_and_login_expiry_are_independent_of_discovery` | 注销后用原会话访问 `/api/v1/me` 仍得到 200 | `app.logout()` 已在事务内删除当前摘要。旧 `security.user()` 验过签名便按用户 ID 读取资料，绕开了会话记录。 | PASS / PASS |
| `test_demo_assets_and_health` | Windows 下 `.js` 的响应类型为 `text/plain; charset=utf-8` | Windows 注册表记录 `.js → text/plain`，Python 初始 MIME 映射沿用了该值，静态资源服务依赖这份映射。 | PASS / PASS |

修复前独立运行这六项，Windows 有 3 项错误和 3 项断言失败。Ubuntu 上复现相同的 5 项会话问题，原静态 MIME 用例通过。完整堆栈保存在各自的基线日志。

## 修复内容与兼容性

| 文件 | 改动 |
| --- | --- |
| [backend/security.py](../../backend/security.py) | 每次登录由 `secrets.token_urlsafe(32)` 生成独立的随机令牌。SQLite 持久化 SHA-256 摘要、用户 ID 和到期时间。认证统一查询摘要及 `until_s > now`。默认期限恢复为 3600 秒，继续支持 `GRAVITY_LOGIN_SECONDS` 覆盖。 |
| [backend/app.py](../../backend/app.py) | 创建应用时将 `.js` 显式映射到 `text/javascript`，保留原有静态资源挂载及 Bearer/查询参数认证入口。 |
| [backend/tests/test_accounts.py](../../backend/tests/test_accounts.py) | 加强原有两项测试，新增两项回归。 |
| 本报告 | 记录复现、修复、平台、测试结果及证据位置。 |

随机令牌使用 Python 提供的安全随机 API。应用明确声明 ECMAScript 的 `text/javascript` 类型。 [Python secrets 文档](https://docs.python.org/3/library/secrets.html#secrets.token_urlsafe) · [Python mimetypes 文档](https://docs.python.org/3/library/mimetypes.html#mimetypes.add_type) · [RFC 9239](https://www.rfc-editor.org/rfc/rfc9239.html#section-6.1.1)

本次迁移状态为 **无需迁移**。`schema.sql`、迁移脚本和 `logins.digest` 主键均与 PR 基线相同。旧会话按已存摘要及原到期时间继续有效，账户与既有会话保存在原结构中。应用仍用同一次 SQLite 事务删除当前会话摘要来注销。多实例部署需使用同一份权威会话数据源才能统一判断过期与注销。

## 专项与新增覆盖

- 原 `test_logout_revokes_only_current_session` 保留原断言，补验同一秒两次登录的 Token 和摘要各自不同、SQLite 只记录两个摘要、两会话独立认证，以及应用重启后被注销的会话仍返回 401。
- 原 `test_expiry_at_exact_boundary` 保留第 3599 秒和第 3600 秒的断言，补验第 3601 秒仍返回 401。Windows 另用 `GRAVITY_LOGIN_SECONDS=45` 验证配置覆盖，返回期限为 45 秒，第 44 秒有效，第 45 秒失效。
- 新增 `test_existing_session_keeps_its_stored_expiry`，验证已存旧格式会话按自己的原到期时间继续工作，跨应用重启及查询参数认证入口均有效。
- 新增 `test_static_asset_types_with_incorrect_js_mapping`，在错误的初始 JS 映射下验证 JavaScript、HTML、CSS、PNG 的响应类型及文件内容。原用例继续验证实际演示页、实际 JavaScript 文件和 Health。

## 全量回归验收

| 指标 | Windows 11 10.0.26300 / Python 3.11.7 | Ubuntu 24.04.5 LTS（WSL2）/ Python 3.12.3 |
| --- | ---: | ---: |
| 原失败专项 | 6/6 | 6/6 |
| 原有用例 | 143/143 | 143/143 |
| 新增用例 | 2/2 | 2/2 |
| 完整 Python 套件 | 145/145 | 145/145 |
| 失败 / 异常 / 跳过 | 0 / 0 / 0 | 0 / 0 / 0 |
| `test_service.py` HTTP 兼容验收 | 18/18 | 18/18 |
| 全量运行耗时 | 102.153 秒 | 119.788 秒 |

两端均使用 `backend/requirements-lock.txt`，依赖完整性检查通过。Ubuntu 使用在 Windows 下载的同版本 Linux wheels 离线安装，测试进程与 SQLite 在 WSL2 中实际运行。Windows 实测应用加载前 `.js` 为 `text/plain`，加载后为 `text/javascript`，CSS 和 HTML 类型正确。按测试名对比两端日志，原 143 项均执行且通过。两份历史迁移输入的 SHA-256 在测试前后完全一致。

与 PR #7 的差异限于上述两个后端实现文件、账号测试和本验收报告。数据库结构、固件、BLE 和前端业务文件的 Git Diff 均为空。未发现新增测试问题。

**验收结论为 ACCEPTED（本地修复与软件回归）。** 本地修复分支提交保留待用户决定是否推送。远程 PR 状态及主分支均保持原样。

## 测试命令与日志证据

工作目录为 `backend/`。全量运行时 `GRAVITY_SPRINT5_FIXTURES` 指向已有两份 Sprint 5 历史 SQLite 原件的目录，测试在自己的临时目录内复制并执行迁移。`GRAVITY_DB` 指向验收环境的临时 SQLite 路径。主测试清除 `GRAVITY_LOGIN_SECONDS` 覆盖，使用默认值。

```text
python -B -m pip check
python -B -m unittest discover -s tests -v
python -B test_service.py
```

Windows 专项执行前将 `PYTHONPATH` 指向 `backend/tests`，Ubuntu 使用 `PYTHONPATH=tests`。基线复现只执行以下命令的前六项，修复后专项执行全部八项。

```bash
python -B -m unittest -v \
  test_accounts.AccountTests.test_logout_revokes_only_current_session \
  test_accounts.AccountTests.test_register_login_and_profile_contract \
  test_accounts.AccountTests.test_restart_preserves_account_and_hashes_not_plaintext \
  test_accounts.AccountTests.test_expiry_at_exact_boundary \
  test_backend.BackendTests.test_logout_and_login_expiry_are_independent_of_discovery \
  test_accounts.AccountTests.test_demo_assets_and_health \
  test_accounts.AccountTests.test_existing_session_keeps_its_stored_expiry \
  test_accounts.AccountTests.test_static_asset_types_with_incorrect_js_mapping
```

原始日志在修复工作树根目录旁的 `../verification/`。下列摘要可用于核对证据原件。

| 日志 | 内容 | SHA-256 |
| --- | --- | --- |
| `windows-baseline-six.log` | Windows 六项基线和完整错误堆栈 | `6238c9465de8524c5144209f907db512aa469a093d24c94589f6ae42113172a0` |
| `linux-baseline-six.log` | Ubuntu 六项基线和完整错误堆栈 | `e677b0d288efca9f0e26a7052319ccb412fc5fd4038816c779ab67525a54b380` |
| `windows-targeted.log` | Windows 八项专项 | `716e422d971f93f686319e4bbbb9e5c25db4b5a98fec9ff10a4bc5b0d9ab1c54` |
| `linux-targeted.log` | Ubuntu 八项专项 | `933872930093186951354d26a92196241f9556310daa2644a36cec22a2d0b9fb` |
| `windows-full.log` | Windows 全量 Python | `1ee45915f39cbe1a19491530230882b3c99654deb5fda3cee7d8dd6c710fae9b` |
| `linux-full.log` | Ubuntu 全量 Python | `9e578e47ca5086c3b1ff47e0d2bbd059b5568d75acd7e08db2deb5cb27d4ae0b` |
| `windows-http.log` | Windows HTTP 兼容验收 | `c068256ae6f90e8a5e56416c1087ed3ae5a4b8e73708be03e4fb133c3c8165c0` |
| `linux-http.log` | Ubuntu HTTP 兼容验收 | `a2507a80b1e5ccb80f07cb7975259d0d61000d5c6bb7c8f632ddc4fb67e6b1dd` |
| `windows-environment.log` | Windows 版本、依赖和 MIME 映射对照 | `2e4dfb9d39a6518f7c050d258615d1cb9f4a2ce6074e28f94f16fd610c24a699` |
| `linux-environment.log` | Ubuntu 版本及依赖 | `6e5182d370bad68baa4929c1a5cc82928a811d24e9485cb5a6f7c56b66f49ebd` |
| `windows-ttl-override.log` | 45 秒有效期覆盖检查 | `3816cfadab2c89eec60c08e05c79339122d19b6301d8717ed9f3b5697418ad45` |
| `test-inventory.json` | 两平台原有与新增用例的逐项对照 | `84820568b263cc6943a915a71cd4aa5a3fb079706aff524485122922aa64ebb7` |
| `fixture-sha256-before.txt` | 历史迁移输入测试前 SHA-256 | `56e997542d13e0558b2bd6dc4eba657c738024285f96a47fb2b89b894a6a1103` |
| `fixture-sha256-after.txt` | 历史迁移输入测试后 SHA-256 | `56e997542d13e0558b2bd6dc4eba657c738024285f96a47fb2b89b894a6a1103` |
