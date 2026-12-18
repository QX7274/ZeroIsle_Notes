import api from './authService';

// 获取系统配置
export const getSystemConfig = async () => {
  try {
    const response = await api.get('/settings/system/all_configs/');
    // AUD-H-010：此前接口失败/返回异常时静默回退到 mockSystemConfig()，
    // 页面显示一份永远不会保存成功的假配置。现在失败必须抛给页面提示。
    if (!response.data || response.data.status !== 'success') {
      throw new Error(response.data?.message || '获取系统配置失败');
    }

    const configData = response.data.data || {};

    // 转换布尔值字符串为实际布尔值
    if (configData.userRegistration === 'true') configData.userRegistration = true;
    if (configData.userRegistration === 'false') configData.userRegistration = false;
    if (configData.emailVerification === 'true') configData.emailVerification = true;
    if (configData.emailVerification === 'false') configData.emailVerification = false;

    // 转换数字字符串为数字
    if (configData.pageSize) configData.pageSize = parseInt(configData.pageSize, 10);
    if (configData.uploadMaxSize) configData.uploadMaxSize = parseInt(configData.uploadMaxSize, 10);

    // 转换文件类型字符串为数组
    if (configData.allowedFileTypes && typeof configData.allowedFileTypes === 'string') {
      configData.allowedFileTypes = configData.allowedFileTypes.split(',');
    }

    return configData;
  } catch (error) {
    console.error('获取系统配置错误:', error);
    throw error;
  }
};

// 更新系统配置
export const updateSystemConfig = async (configData) => {
  try {
    const response = await api.post('/settings/system/update_config/', configData);
    // AUD-H-010：失败时不再返回假的 success。
    if (!response.data || response.data.status !== 'success') {
      throw new Error(response.data?.message || '系统配置更新失败');
    }
    return { success: true, message: '系统配置更新成功', data: response.data.data };
  } catch (error) {
    console.error('更新系统配置错误:', error);
    throw error;
  }
};

// 获取安全配置
export const getSecurityConfig = async () => {
  try {
    const response = await api.get('/settings/system/by_key/', {
      params: { key: 'security_config' }
    });

    // AUD-H-010：失败时不再回退 mockSecurityConfig()。
    if (!response.data || response.data.status !== 'success') {
      throw new Error(response.data?.message || '获取安全配置失败');
    }

    const rawValue = response.data.data?.value;
    try {
      return JSON.parse(rawValue);
    } catch (parseError) {
      // 配置损坏是真实故障，不能静默换成一份默认值让管理员以为已生效。
      throw new Error('安全配置内容不是合法 JSON，请联系管理员检查配置');
    }
  } catch (error) {
    console.error('获取安全配置错误:', error);
    throw error;
  }
};

// 更新安全配置
export const updateSecurityConfig = async (configData) => {
  try {
    const response = await api.post('/settings/system/batch_update/', [
      {
        key: 'security_config',
        value: JSON.stringify(configData),
        description: '安全配置'
      }
    ]);

    // AUD-H-010：失败时不再返回假的 success。
    if (!response.data || response.data.status !== 'success') {
      throw new Error(response.data?.message || '安全配置更新失败');
    }
    return { success: true, message: '安全配置更新成功', data: response.data.data };
  } catch (error) {
    console.error('更新安全配置错误:', error);
    throw error;
  }
};

// 获取管理员列表
//
// 修复：此函数原先**直接返回 mockAdmins(params) 的假数据**，
// 真实接口调用被注释掉了。现在后端已补上 /settings/admins
// （users 集合中 is_staff/is_superuser 的受控视图，见 admin_views.py），
// 因此改回真实请求 —— 否则管理员管理页展示的是一份虚构名单。
export const getAdmins = async (params) => {
  try {
    const response = await api.get('/settings/admins/', { params });
    // 后端返回 {count, results}，与前端列表组件期望的形状一致；
    // 这里统一成 {data, total} 以免调用方再判断两种形状。
    return {
      data: response.data.results ?? response.data,
      total: response.data.count ?? (response.data.results || []).length,
    };
  } catch (error) {
    console.error('获取管理员列表错误:', error);
    throw error;
  }
};

// 创建管理员
export const createAdmin = async (adminData) => {
  try {
    const response = await api.post('/settings/admins/', adminData);
    return response.data;
  } catch (error) {
    console.error('创建管理员错误:', error);
    throw error;
  }
};

// 更新管理员
export const updateAdmin = async (id, adminData) => {
  try {
    const response = await api.put(`/settings/admins/${id}/`, adminData);
    return response.data;
  } catch (error) {
    console.error('更新管理员错误:', error);
    throw error;
  }
};

// 删除管理员
export const deleteAdmin = async (id) => {
  try {
    const response = await api.delete(`/settings/admins/${id}/`);
    return response.data;
  } catch (error) {
    console.error('删除管理员错误:', error);
    throw error;
  }
};

// 重置管理员密码（AUD-H-009）
//
// 后端 reset_password 动作生成 12 位随机密码并返回 {new_password}；
// 此前页面把新密码塞进 updateAdmin({password})，后端 update 不处理 password，
// 属于「提示重置成功但密码根本没变」。
export const resetAdminPassword = async (id) => {
  try {
    const response = await api.post(`/settings/admins/${id}/reset_password/`);
    return response.data;
  } catch (error) {
    console.error('重置管理员密码错误:', error);
    throw error;
  }
};

// 获取角色列表
export const getRoles = async () => {
  try {
    const response = await api.get('/settings/roles/');
    return response.data;
  } catch (error) {
    console.error('获取角色列表错误:', error);
    throw error;
  }
};

// 创建角色
export const createRole = async (roleData) => {
  try {
    const response = await api.post('/settings/roles/', roleData);
    return response.data;
  } catch (error) {
    console.error('创建角色错误:', error);
    throw error;
  }
};

// 更新角色
export const updateRole = async (id, roleData) => {
  try {
    const response = await api.put(`/settings/roles/${id}/`, roleData);
    return response.data;
  } catch (error) {
    console.error('更新角色错误:', error);
    throw error;
  }
};

// 删除角色
export const deleteRole = async (id) => {
  try {
    const response = await api.delete(`/settings/roles/${id}/`);
    return response.data;
  } catch (error) {
    console.error('删除角色错误:', error);
    throw error;
  }
};

// 获取系统公告列表
export const getAnnouncements = async (params) => {
  try {
    // AUD-H-010：不再在接口失败时返回 mockAnnouncements。
    const response = await api.get('/settings/announcements/', { params });
    return response.data;
  } catch (error) {
    console.error('获取系统公告列表错误:', error);
    throw error;
  }
};

// 创建系统公告
export const createAnnouncement = async (announcementData) => {
  try {
    const response = await api.post('/settings/announcements', announcementData);
    return response.data;
  } catch (error) {
    console.error('创建系统公告错误:', error);
    throw error;
  }
};

// 更新系统公告
export const updateAnnouncement = async (id, announcementData) => {
  try {
    const response = await api.put(`/settings/announcements/${id}`, announcementData);
    return response.data;
  } catch (error) {
    console.error('更新系统公告错误:', error);
    throw error;
  }
};

// 删除系统公告
export const deleteAnnouncement = async (id) => {
  try {
    const response = await api.delete(`/settings/announcements/${id}`);
    return response.data;
  } catch (error) {
    console.error('删除系统公告错误:', error);
    throw error;
  }
};

// 创建数据库备份
export const createBackup = async () => {
  try {
    const response = await api.post('/settings/backup');
    return response.data;
  } catch (error) {
    console.error('创建数据库备份错误:', error);
    throw error;
  }
};

// 获取备份列表
export const getBackups = async () => {
  try {
    // AUD-H-010：不再在接口失败时返回 mockBackups；
    // 同时把路径改为后端真实注册的 /settings/backups/（复数）。
    const response = await api.get('/settings/backups/');
    return response.data;
  } catch (error) {
    console.error('获取备份列表错误:', error);
    throw error;
  }
};


// 恢复数据库
export const restoreBackup = async (backupId) => {
  try {
    const response = await api.post(`/settings/backup/${backupId}/restore`);
    return response.data;
  } catch (error) {
    console.error('恢复数据库错误:', error);
    throw error;
  }
};

// 删除备份
export const deleteBackup = async (backupId) => {
  try {
    const response = await api.delete(`/settings/backup/${backupId}`);
    return response.data;
  } catch (error) {
    console.error('删除备份错误:', error);
    throw error;
  }
};
