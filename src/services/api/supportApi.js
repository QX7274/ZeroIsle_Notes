import apiClient from './apiClient';
import { unwrapResponse } from './unwrapResponse';

/**
 * 用户反馈。后端：POST /api/v1/support/feedback/
 * 返回 {success, data:{id,status,created_at}}。
 */
export const submitFeedback = async ({ type = 'other', content, contact = '' }) => {
  const response = await apiClient.post('/support/feedback/', {
    type,
    content,
    contact,
  });
  return unwrapResponse(response);
};

const supportApi = { submitFeedback };
export default supportApi;
