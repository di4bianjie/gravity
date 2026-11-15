import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 一次性任务（提交、保存）：用 ref 防止同一等待期间重复提交。
 */
export function useTask() {
  const busyRef = useRef(false);
  const [state, setState] = useState({ busy: false, error: '', done: false });

  const run = useCallback(async (fn) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setState({ busy: true, error: '', done: false });
    try {
      await fn();
      setState({ busy: false, error: '', done: true });
      return true;
    } catch (error) {
      if (error?.name === 'AbortError') {
        setState({ busy: false, error: '', done: false });
        return false;
      }
      setState({ busy: false, error: error.message || '操作失败', done: false });
      return false;
    } finally {
      busyRef.current = false;
    }
  }, []);

  return { ...state, run };
}

/**
 * 读取资源：依赖变化时取消旧请求，并忽略晚到的旧结果。
 */
export function useResource(loader) {
  const [result, setResult] = useState({ phase: 'loading', data: null, message: '' });

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setResult((prev) =>
      prev.phase === 'ready' ? prev : { phase: 'loading', data: null, message: '' }
    );

    Promise.resolve()
      .then(() => loader(controller.signal))
      .then((data) => {
        if (!alive) return;
        setResult({ phase: 'ready', data, message: '' });
      })
      .catch((error) => {
        if (!alive || error?.name === 'AbortError') return;
        setResult({ phase: 'error', data: null, message: error.message || '读取失败' });
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [loader]);

  return result;
}
