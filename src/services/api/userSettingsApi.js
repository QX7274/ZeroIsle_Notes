/**
 * 用户设置 API（提醒通知偏好）
 *
 * AUD-D-006：通知偏好必须与服务端发送端共用同一份数据，
 * 否则设置页关闭提醒后服务端仍会按默认偏好推送。
 */
import instance from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import { API_ENDPOINTS } from '../../config/api';

const withSuccess = (response) => ({
  success: true,
  data: unwrapResponse(response),
});

/**
 * 获取服务端通知偏好
 * @returns {Promise<{success: boolean, data: object}>}
 */
export const getNotificationPreferences = async () => {
  const response = await instance.get(API_ENDPOINTS.AUTH.NOTIFICATION_PREFERENCES);
  return withSuccess(response);
};

/**
 * 更新服务端通知偏好（后端按类别/渠道白名单合并）
 * @param {object} preferences 例如 { reminders: { push: true, quiet_hours: {...} } }
 * @returns {Promise<{success: boolean, data: object}>}
 */
export const updateNotificationPreferences = async (preferences) => {
  const response = await instance.patch(
    API_ENDPOINTS.AUTH.NOTIFICATION_PREFERENCES,
    preferences,
  );
  return withSuccess(response);
};

export default {
  getNotificationPreferences,
  updateNotificationPreferences,
};
