import React, { useState, useEffect } from 'react';
import { Table, Card, Button, Space, Input, Modal, Form, message, Typography, Popconfirm, Tag, Select, Avatar } from 'antd';
import { PlusOutlined, EditOutlined, DeleteOutlined, ExclamationCircleOutlined, UserOutlined, LockOutlined } from '@ant-design/icons';
import { getAdmins, createAdmin, updateAdmin, deleteAdmin, getRoles, resetAdminPassword } from '../../services/settingsService';

const {Title} = Typography;
const { confirm } = Modal;
const { Option } = Select;

const AdminManagement = () => {
  const [admins, setAdmins] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [passwordModalVisible, setPasswordModalVisible] = useState(false);
  const [modalTitle, setModalTitle] = useState('');
  const [editingAdmin, setEditingAdmin] = useState(null);
  const [form] = Form.useForm();
  const [searchText, setSearchText] = useState('');
  
  // 获取管理员列表
  const fetchAdmins = async () => {
    try {
      setLoading(true);
      const data = await getAdmins();
      // AUD-H-008：getAdmins 返回 {data,total}，此前直接把整个对象
      // 交给 setAdmins，Table 的 dataSource 不是数组，列表恒为空。
      setAdmins(Array.isArray(data) ? data : data.data || []);
    } catch (error) {
      console.error('获取管理员列表失败:', error);
      message.error('获取管理员列表失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  // 获取角色列表
  const fetchRoles = async () => {
    try {
      const data = await getRoles();
      // AUD-H-008：后端返回 {count,results,can_customize,note}；
      // 此前 setRoles(data) 得到的是对象，roles.map 直接抛错。
      setRoles(Array.isArray(data) ? data : data.results || []);
    } catch (error) {
      console.error('获取角色列表失败:', error);
      message.error('获取角色列表失败，请稍后重试');
    }
  };
  
  useEffect(() => {
    fetchAdmins();
    fetchRoles();
  }, []);
  
  // 打开创建管理员模态框
  const showCreateModal = () => {
    setModalTitle('创建管理员');
    setEditingAdmin(null);
    form.resetFields();
    setModalVisible(true);
  };
  
  // 打开编辑管理员模态框
  const showEditModal = (admin) => {
    setModalTitle('编辑管理员');
    setEditingAdmin(admin);
    form.resetFields();
    form.setFieldsValue({
      username: admin.username,
      email: admin.email,
      role: admin.role,
      status: admin.status,
    });
    setModalVisible(true);
  };
  
  // 打开重置密码模态框
  const showPasswordModal = (admin) => {
    setEditingAdmin(admin);
    setPasswordModalVisible(true);
  };
  
  // 处理模态框确认
  const handleModalOk = async () => {
    try {
      const values = await form.validateFields();

      if (editingAdmin) {
        // AUD-H-008：后端 update 只认 email / role / status，
        // 之前发送的 roleId / isActive 全被静默忽略，保存等于没改。
        await updateAdmin(editingAdmin.id, {
          email: values.email,
          role: values.role,
          status: values.status,
        });
        message.success('更新管理员成功');
      } else {
        // 后端「新增管理员」= 把已有用户提升为管理员，只接受 username / role。
        await createAdmin({
          username: values.username,
          role: values.role,
        });
        message.success('创建管理员成功');
      }

      setModalVisible(false);
      fetchAdmins();
    } catch (error) {
      console.error('保存管理员失败:', error);
      message.error(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          '保存管理员失败，请稍后重试'
      );
    }
  };

  // 处理重置密码
  const handlePasswordOk = async () => {
    try {
      // AUD-H-009：此前 updateAdmin({password}) 后端不处理 password，
      // 提示成功但密码未变。现调用 reset_password 动作并展示生成的新密码。
      const result = await resetAdminPassword(editingAdmin.id);
      setPasswordModalVisible(false);
      if (result?.new_password) {
        Modal.success({
          title: '密码已重置',
          content: (
            <div>
              <p>
                管理员 <strong>{editingAdmin.username}</strong> 的新密码：
              </p>
              <p>
                <Typography.Text copyable code>
                  {result.new_password}
                </Typography.Text>
              </p>
              <p>请立即复制并通过安全渠道转交给对方，关闭后将无法再次查看。</p>
            </div>
          ),
        });
      } else {
        message.success(result?.message || '密码已重置');
      }
    } catch (error) {
      console.error('重置密码失败:', error);
      message.error(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          '重置密码失败，请稍后重试'
      );
    }
  };
  
  // 处理删除管理员
  const handleDelete = async (id) => {
    try {
      await deleteAdmin(id);
      message.success('删除管理员成功');
      fetchAdmins();
    } catch (error) {
      console.error('删除管理员失败:', error);
      message.error('删除管理员失败，请稍后重试');
    }
  };
  
  // 表格列定义
  const columns = [
    {
      title: '用户名',
      dataIndex: 'username',
      key: 'username',
      render: (text, record) => (
        <Space>
          <Avatar icon={<UserOutlined />} src={record.avatar} />
          {text}
        </Space>
      ),
    },
    {
      title: '邮箱',
      dataIndex: 'email',
      key: 'email',
    },
    {
      title: '角色',
      dataIndex: 'role',
      key: 'role',
      // AUD-H-008：后端 role 是字符串（superadmin/admin），不是 {name} 对象。
      render: (role) =>
        role === 'superadmin' ? '超级管理员' : role === 'admin' ? '管理员' : '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (status) => (
        <Tag color={status === 'active' ? 'green' : 'red'}>
          {status === 'active' ? '活跃' : '禁用'}
        </Tag>
      ),
    },
    {
      title: '最后登录时间',
      dataIndex: 'lastLogin',
      key: 'lastLogin',
      render: (time) => time || '-',
    },
    {
      title: '最后登录IP',
      dataIndex: 'lastLoginIp',
      key: 'lastLoginIp',
      render: (ip) => ip || '-',
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
    },
    {
      title: '操作',
      key: 'action',
      render: (_, record) => (
        <Space size="middle">
          <Button
            type="text"
            icon={<EditOutlined />}
            onClick={() => showEditModal(record)}
          />
          <Button
            type="text"
            icon={<LockOutlined />}
            onClick={() => showPasswordModal(record)}
          />
          <Popconfirm
            title="确定要删除该管理员吗？"
            onConfirm={() => handleDelete(record.id)}
            okText="确定"
            cancelText="取消"
          >
            <Button type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];
  
  // 过滤管理员
  const filteredAdmins = admins.filter(
    (admin) => 
      admin.username.toLowerCase().includes(searchText.toLowerCase()) ||
      admin.email.toLowerCase().includes(searchText.toLowerCase())
  );
  
  return (
    <div className="admin-management-container">
      <div className="page-header">
        <Title level={3}>管理员管理</Title>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={showCreateModal}
        >
          创建管理员
        </Button>
      </div>
      
      <Card className="search-card">
        <Input.Search
          placeholder="搜索用户名/邮箱"
          allowClear
          enterButton="搜索"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          style={{ width: 300 }}
        />
      </Card>
      
      <Table
        columns={columns}
        dataSource={filteredAdmins}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 10 }}
      />
      
      {/* 创建/编辑管理员模态框 */}
      <Modal
        title={modalTitle}
        open={modalVisible}
        onOk={handleModalOk}
        onCancel={() => setModalVisible(false)}
        destroyOnClose
      >
        <Form
          form={form}
          layout="vertical"
        >
          <Form.Item
            name="username"
            label="用户名"
            rules={[{ required: true, message: '请输入用户名' }]}
            extra={editingAdmin ? undefined : '管理员必须是已存在的用户，此处填写其用户名'}
          >
            <Input placeholder="请输入用户名" disabled={Boolean(editingAdmin)} />
          </Form.Item>
          {/* AUD-H-008：后端 create 只接受 username/role（提升已有用户），
              邮箱与密码字段在新增时不参与，隐藏以免误导。 */}
          {editingAdmin && (
            <Form.Item
              name="email"
              label="邮箱"
              rules={[{ type: 'email', message: '请输入有效的邮箱地址' }]}
            >
              <Input placeholder="请输入邮箱" />
            </Form.Item>
          )}
          <Form.Item
            name="role"
            label="角色"
            rules={[{ required: true, message: '请选择角色' }]}
          >
            <Select placeholder="请选择角色">
              {roles.map((role) => (
                <Option key={role.id} value={role.id}>
                  {role.name}
                </Option>
              ))}
            </Select>
          </Form.Item>
          {editingAdmin && (
            <Form.Item
              name="status"
              label="状态"
              rules={[{ required: true, message: '请选择状态' }]}
            >
              <Select>
                <Option value="active">活跃</Option>
                <Option value="inactive">禁用</Option>
              </Select>
            </Form.Item>
          )}
        </Form>
      </Modal>
      
      {/* 重置密码模态框：后端生成随机密码，无需手动输入 */}
      <Modal
        title="重置密码"
        open={passwordModalVisible}
        onOk={handlePasswordOk}
        onCancel={() => setPasswordModalVisible(false)}
        destroyOnClose
      >
        <p>
          系统将为管理员 <strong>{editingAdmin?.username}</strong>{' '}
          生成一个 12 位随机密码，重置后需将新密码转交对方。
        </p>
      </Modal>
    </div>
  );
};

export default AdminManagement;
