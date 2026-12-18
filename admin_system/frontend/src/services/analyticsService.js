import api from './authService';
import { downloadUrlWithAuth } from './downloadService';

// 获取仪表盘数据
export const getDashboardData = async () => {
  try {
    const response = await api.get('/analytics/widgets/dashboard_data/');
    return response.data;
  } catch (error) {
    console.error('获取仪表盘数据错误:', error);
    throw error;
  }
};

// 获取用户分析数据
export const getUserAnalytics = async (params) => {
  try {
    const response = await api.get('/analytics/analytics/user_analytics/', { params });
    return response.data;
  } catch (error) {
    console.error('获取用户分析数据错误:', error);
    throw error;
  }
};

// 获取内容分析数据
export const getContentAnalytics = async (params) => {
  try {
    const response = await api.get('/analytics/analytics/content_analytics/', { params });
    return response.data;
  } catch (error) {
    console.error('获取内容分析数据错误:', error);
    throw error;
  }
};

// 获取系统分析数据
export const getSystemAnalytics = async (params) => {
  try {
    const response = await api.get('/analytics/analytics/system_analytics/', { params });
    return response.data;
  } catch (error) {
    console.error('获取系统分析数据错误:', error);
    throw error;
  }
};

// 获取报表列表
export const getReports = async (params) => {
  try {
    const response = await api.get('/analytics/reports/', { params });
    const payload = response.data || {};
    // AUD-H-007 关联缺陷：页面按 {data,total} 消费，而此方法此前原样返回
    // DRF 分页对象 {count,results}，导致报表列表恒为空、总数恒为 0。
    if (Array.isArray(payload)) {
      return { data: payload, total: payload.length, raw: payload };
    }
    return {
      ...payload,
      data: payload.results || [],
      total: payload.count || 0,
      raw: payload,
    };
  } catch (error) {
    console.error('获取报表列表错误:', error);
    throw error;
  }
};

// 获取报表详情
export const getReportDetail = async (reportId) => {
  try {
    const response = await api.get(`/analytics/reports/${reportId}/`);
    return response.data;
  } catch (error) {
    console.error('获取报表详情错误:', error);
    throw error;
  }
};

// 生成报表
export const generateReport = async (reportData) => {
  try {
    const response = await api.post('/analytics/reports/generate/', reportData);
    return response.data;
  } catch (error) {
    console.error('生成报表错误:', error);
    throw error;
  }
};

// 删除报表
export const deleteReport = async (reportId) => {
  try {
    // AUD-H-007：页面此前只弹「已删除」，从未调用接口。
    const response = await api.delete(`/analytics/reports/${reportId}/`);
    return response.data;
  } catch (error) {
    console.error('删除报表错误:', error);
    throw error;
  }
};

// 导出报表
export const exportReport = async (reportId, format = 'csv') => {
  try {
    // AUD-H-006：window.open 不带鉴权头，导出接口必 401；改为 blob 下载。
    await downloadUrlWithAuth(
      `/analytics/reports/${reportId}/export/?format=${format}`,
      `report-${reportId}.${format}`
    );
    return { status: 'success' };
  } catch (error) {
    console.error('导出报表错误:', error);
    throw error;
  }
};

// 获取报表模板列表
export const getReportTemplates = async (params) => {
  try {
    const response = await api.get('/analytics/templates/', { params });
    return response.data;
  } catch (error) {
    console.error('获取报表模板列表错误:', error);
    throw error;
  }
};

// 获取报表模板详情
export const getReportTemplateDetail = async (templateId) => {
  try {
    const response = await api.get(`/analytics/templates/${templateId}/`);
    return response.data;
  } catch (error) {
    console.error('获取报表模板详情错误:', error);
    throw error;
  }
};

// 使用模板生成报表
export const generateReportFromTemplate = async (templateId, reportData) => {
  try {
    const response = await api.post(`/analytics/templates/${templateId}/generate_report/`, reportData);
    return response.data;
  } catch (error) {
    console.error('使用模板生成报表错误:', error);
    throw error;
  }
};

// 创建报表模板
export const createReportTemplate = async (templateData) => {
  try {
    // AUD-H-007：模板新建此前只弹成功提示，没有真实请求。
    const response = await api.post('/analytics/templates/', templateData);
    return response.data;
  } catch (error) {
    console.error('创建报表模板错误:', error);
    throw error;
  }
};

// 更新报表模板
export const updateReportTemplate = async (templateId, templateData) => {
  try {
    const response = await api.put(
      `/analytics/templates/${templateId}/`,
      templateData
    );
    return response.data;
  } catch (error) {
    console.error('更新报表模板错误:', error);
    throw error;
  }
};

// 删除报表模板
export const deleteReportTemplate = async (templateId) => {
  try {
    const response = await api.delete(`/analytics/templates/${templateId}/`);
    return response.data;
  } catch (error) {
    console.error('删除报表模板错误:', error);
    throw error;
  }
};

// 获取仪表盘小部件列表
export const getWidgets = async (params) => {
  try {
    const response = await api.get('/analytics/widgets/', { params });
    return response.data;
  } catch (error) {
    console.error('获取仪表盘小部件列表错误:', error);
    throw error;
  }
};

// 创建仪表盘小部件
export const createWidget = async (widgetData) => {
  try {
    const response = await api.post('/analytics/widgets/', widgetData);
    return response.data;
  } catch (error) {
    console.error('创建仪表盘小部件错误:', error);
    throw error;
  }
};

// 更新仪表盘小部件
export const updateWidget = async (widgetId, widgetData) => {
  try {
    const response = await api.put(`/analytics/widgets/${widgetId}/`, widgetData);
    return response.data;
  } catch (error) {
    console.error('更新仪表盘小部件错误:', error);
    throw error;
  }
};

// 删除仪表盘小部件
export const deleteWidget = async (widgetId) => {
  try {
    const response = await api.delete(`/analytics/widgets/${widgetId}/`);
    return response.data;
  } catch (error) {
    console.error('删除仪表盘小部件错误:', error);
    throw error;
  }
};
