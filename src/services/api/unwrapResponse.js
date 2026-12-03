/**
 * apiClient 的响应拦截器有两种返回形态：
 * 1. 普通响应：直接返回 `response.data`（裸数组/对象），不再有 axios 包装；
 * 2. `{code, message, data}` 统一包装：把 `response.data` 替换为 payload 后仍返回 axios response。
 *
 * 因此业务代码不能假设返回值一定是 axios response，也不能假设一定是 payload。
 * 用 `config` + 数字 `status` 识别真正的 axios response，其余原样返回。
 */
export const unwrapResponse = response => {
  const isAxiosResponse =
    response &&
    typeof response === 'object' &&
    response.config !== undefined &&
    typeof response.status === 'number' &&
    'data' in response;

  return isAxiosResponse ? response.data : response;
};

export default unwrapResponse;
