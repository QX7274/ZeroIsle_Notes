import axios from 'axios';
import { jwtDecode } from 'jwt-decode';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000/api';

// 创建axios实例
const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// 请求拦截器 - 添加token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('adminToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// 响应拦截器 - 处理 token 过期（AUD-H-013）
//
// 原实现任何 401 都直接清空 localStorage 并整页跳登录：登录接口自己返回
// 401（用户名/密码错误）也会触发重载，页面刚拿到的错误提示随即丢失；
// access token 过期时也不会尝试 refresh，长会话直接被中断。
//
// 现行为：
// 1. 登录/刷新/改密等凭据入口的 401 交给调用方展示，不清会话、不跳转；
// 2. 其他接口 401 先用 refresh token 静默换 access，并重放原请求一次；
// 3. 刷新失败（无 refresh 或 refresh 也过期）才清理会话并跳登录。
const CREDENTIAL_ENDPOINTS = ['/auth/login/', '/auth/refresh/', '/auth/password/'];

const isCredentialEndpoint = (url = '') =>
  CREDENTIAL_ENDPOINTS.some((endpoint) => url.includes(endpoint));

const clearSession = () => {
  localStorage.removeItem('adminToken');
  localStorage.removeItem('adminRefreshToken');
  localStorage.removeItem('adminUser');
};

let refreshPromise = null;

const refreshAccessToken = () => {
  if (refreshPromise) {
    return refreshPromise;
  }
  const refresh = localStorage.getItem('adminRefreshToken');
  if (!refresh) {
    return Promise.reject(new Error('缺少刷新令牌'));
  }
  // 注意：这里直接用 axios，而不是 api 实例，避免刷新请求再次进入
  // 401 拦截器形成递归。
  refreshPromise = axios
    .post(`${API_URL}/auth/refresh/`, { refresh })
    .then((response) => {
      const body = response.data || {};
      const access = (body.data && body.data.access) || body.access;
      if (!access) {
        throw new Error('刷新令牌响应缺少 access');
      }
      localStorage.setItem('adminToken', access);
      return access;
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
};

const redirectToLogin = () => {
  if (window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
};

api.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    const status = error.response && error.response.status;
    const originalRequest = error.config || {};

    if (status !== 401 || isCredentialEndpoint(originalRequest.url)) {
      return Promise.reject(error);
    }

    // 已经刷新并重放过一次仍 401：refresh 失效，结束会话。
    if (originalRequest._retriedAfterRefresh) {
      clearSession();
      redirectToLogin();
      return Promise.reject(error);
    }

    originalRequest._retriedAfterRefresh = true;
    return refreshAccessToken()
      .then((access) => {
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${access}`;
        return api(originalRequest);
      })
      .catch((refreshError) => {
        clearSession();
        redirectToLogin();
        return Promise.reject(refreshError);
      });
  }
);

// 登录
//
// 后端 LoginView 返回的是 {status, message, data: {access, refresh, user}} 信封，
// 且路由带尾斜杠（/api/auth/login/）。旧实现调用无尾斜杠路径并直接返回信封，
// 登录页读 response.success / response.token 永远是 undefined —— 登录“成功但进不去”。
// 这里统一解包成页面可直接消费的形状，避免每个调用方各解一次。
export const login = async (username, password) => {
  try {
    const response = await api.post('/auth/login/', { username, password });
    const body = response.data || {};
    const payload = body.data || {};
    return {
      success: body.status === 'success' || body.success === true,
      message: body.message || '',
      token: payload.access || body.access || body.token || '',
      refreshToken: payload.refresh || body.refresh || body.refreshToken || '',
      user: payload.user || body.user || null,
      raw: body,
    };
  } catch (error) {
    console.error('登录错误:', error);
    throw error;
  }
};

// 退出登录
export const logout = async () => {
  try {
    const refresh = localStorage.getItem('adminRefreshToken');
    const response = await api.post('/auth/logout/', refresh ? { refresh } : {});
    return response.data;
  } catch (error) {
    console.error('退出登录错误:', error);
    throw error;
  }
};

// 检查认证状态（本地校验 JWT；access 过期时尝试静默刷新）
export const checkAuth = async () => {
  const token = localStorage.getItem('adminToken');
  if (token) {
    try {
      const decodedToken = jwtDecode(token);
      const currentTime = Date.now() / 1000;
      if (decodedToken.exp >= currentTime) {
        return true;
      }
    } catch (error) {
      console.error('认证检查错误:', error);
    }
  }

  // AUD-H-013：access 缺失/过期不代表会话结束，refresh 仍有效时静默续期，
  // 避免用户每小时被强制踢回登录页。
  try {
    await refreshAccessToken();
    return true;
  } catch (error) {
    clearSession();
    return false;
  }
};

// 获取当前用户信息
export const getCurrentUser = async () => {
  try {
    // 修复：原路径 `/auth/me` 在后端不存在，真实端点是 `/auth/check/`
    // （CheckAuthView，返回 {status, data:{isAuthenticated, user}}）。
    // AdminLayout 用它渲染当前登录用户，路径错会导致顶栏信息一直为空。
    const response = await api.get('/auth/check/');
    const body = response.data || {};
    // 后端返回 {status, data:{isAuthenticated, user}}；直接返回 body 会让顶栏
    // 把整个信封当成用户对象，userInfo.username/avatar 永远是 undefined。
    return body.data ? body.data.user : body.user || body;
  } catch (error) {
    console.error('获取用户信息错误:', error);
    throw error;
  }
};

// 更新用户密码
export const updatePassword = async (oldPassword, newPassword) => {
  try {
    const response = await api.put('/auth/password/', { oldPassword, newPassword });
    return response.data;
  } catch (error) {
    console.error('更新密码错误:', error);
    throw error;
  }
};

export default api;
