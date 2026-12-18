import React, { useState, useEffect } from 'react';
import {Card,
  Descriptions,
  Tag,
  Spin,
  Button,
  message,
  Typography,
  Space,
  Tabs,
  Divider,
  Row,
  Col,
  Avatar,
  Popconfirm,
  Badge,
  Statistic,
  Table,
  Modal,
  Empty} from 'antd';
import {useParams,
  useNavigate} from 'react-router-dom';
import {UserOutlined,
  FileTextOutlined,
  TagOutlined,
  CalendarOutlined,
  EyeOutlined,
  LikeOutlined,
  CommentOutlined,
  DeleteOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  HistoryOutlined,
  DownloadOutlined} from '@ant-design/icons';
import {getNoteDetail,
  deleteNote,
  updateNoteStatus,
  getNoteVersions,
  restoreNoteVersion} from '../../services/noteService';
import {PageHeader} from '../../components/common';

const { Title, Text, Paragraph } = Typography;
const { TabPane } = Tabs;

const NoteDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [note, setNote] = useState(null);
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('1');
  const [versionPreview, setVersionPreview] = useState(null);
  const [restoringVersionId, setRestoringVersionId] = useState(null);

  // 获取笔记详情
  const fetchNoteDetail = async () => {
    try {
      setLoading(true);
      const data = await getNoteDetail(id);
      setNote(data);
    } catch (error) {
      console.error('获取笔记详情失败:', error);
      message.error('获取笔记详情失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  // 获取笔记版本历史
  const fetchNoteVersions = async () => {
    try {
      setVersionsLoading(true);
      const data = await getNoteVersions(id);
      setVersions(data);
    } catch (error) {
      console.error('获取笔记版本历史失败:', error);
      message.error('获取笔记版本历史失败，请稍后重试');
    } finally {
      setVersionsLoading(false);
    }
  };

  useEffect(() => {
    fetchNoteDetail();
  }, [id]);

  // 处理标签页切换
  const handleTabChange = (key) => {
    setActiveTab(key);
    if (key === '2' && versions.length === 0) {
      fetchNoteVersions();
    }
  };

  // 处理返回
  const handleBack = () => {
    navigate('/notes');
  };

  // 处理删除笔记
  const handleDelete = async () => {
    try {
      await deleteNote(id);
      message.success('删除笔记成功');
      navigate('/notes');
    } catch (error) {
      console.error('删除笔记失败:', error);
      message.error('删除笔记失败，请稍后重试');
    }
  };

  // 处理更新笔记状态
  const handleUpdateStatus = async (status) => {
    try {
      await updateNoteStatus(id, status);
      message.success(`${status === 'published' ? '发布' : '隐藏'}笔记成功`);
      fetchNoteDetail();
    } catch (error) {
      console.error('更新笔记状态失败:', error);
      message.error('更新笔记状态失败，请稍后重试');
    }
  };

  // 查看历史版本内容（NA-STACK-01）
  const handleViewVersion = (record) => {
    setVersionPreview(record);
  };

  // 恢复历史版本（NA-STACK-01）
  const handleRestoreVersion = (record) => {
    Modal.confirm({
      title: `恢复到版本 ${record.version}？`,
      content: '当前正文会被该版本覆盖；历史版本仍保留，可再次回退。',
      okText: '恢复',
      cancelText: '取消',
      onOk: async () => {
        setRestoringVersionId(record.id);
        try {
          await restoreNoteVersion(id, record.id);
          message.success(`已恢复到版本 ${record.version}`);
          await Promise.all([fetchNoteDetail(), fetchNoteVersions()]);
        } catch (error) {
          console.error('恢复笔记版本失败:', error);
          message.error('恢复版本失败，请稍后重试');
        } finally {
          setRestoringVersionId(null);
        }
      },
    });
  };

  // 处理下载笔记
  //
  // AUD-H-015：后端详情字段是 tags_list / created_at / updated_at，
  // 原实现读 tags / createdAt / updatedAt，标签和时间恒为空。
  const handleDownload = () => {
    if (!note) return;

    try {
      const tags = note.tags_list || [];
      let content = `# ${note.title}\n\n`;
      content += `作者: ${note.username || "-"}\n`;
      content += `分类: ${note.category_name || '无分类'}\n`;
      content += `标签: ${tags.map(tag => tag.name).join(', ') || '无标签'}\n`;
      content += `创建时间: ${note.created_at || ''}\n`;
      content += `更新时间: ${note.updated_at || ''}\n\n`;
      content += `${note.content || ''}\n`;

      // 创建Blob对象
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });

      // 创建下载链接
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);

      // 设置下载属性
      link.setAttribute('href', url);
      link.setAttribute('download', `${note.title}.md`);
      link.style.visibility = 'hidden';

      // 添加到文档并触发点击
      document.body.appendChild(link);
      link.click();

      // 清理
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      message.success('笔记下载成功');
    } catch (error) {
      console.error('下载笔记失败:', error);
      message.error('下载笔记失败，请稍后重试');
    }
  };

  if (loading) {
    return (
      <div className="loading-container">
        <Spin size="large" />
        <p>加载笔记详情...</p>
      </div>
    );
  }

  if (!note) {
    return (
      <div className="not-found-container">
        <Title level={3}>未找到笔记</Title>
        <Button type="primary" onClick={() => navigate('/notes')}>
          返回笔记列表
        </Button>
      </div>
    );
  }

  return (
    <div className="note-detail-container">
      <PageHeader
        title={note.title}
        subTitle={
          <Badge
            status={note.status === 'published' ? 'success' : 'warning'}
            text={note.status === 'published' ? '已发布' : '草稿'}
          />
        }
        backButton={true}
        onBack={handleBack}
        breadcrumb={[
          { title: '首页', path: '/' },
          { title: '内容管理', path: '/notes' },
          { title: '笔记详情' }
        ]}
        extra={[
          <Button
            key="download"
            icon={<DownloadOutlined />}
            onClick={handleDownload}
          >
            下载
          </Button>,
          note.status === 'published' ? (
            <Popconfirm
              key="hide"
              title="确定要隐藏该笔记吗？"
              description="隐藏后用户将无法看到此笔记"
              onConfirm={() => handleUpdateStatus('draft')}
              okText="确定"
              cancelText="取消"
            >
              <Button icon={<ExclamationCircleOutlined />}>隐藏</Button>
            </Popconfirm>
          ) : (
            <Popconfirm
              key="publish"
              title="确定要发布该笔记吗？"
              description="发布后所有用户都能看到此笔记"
              onConfirm={() => handleUpdateStatus('published')}
              okText="确定"
              cancelText="取消"
            >
              <Button type="primary" icon={<CheckCircleOutlined />}>发布</Button>
            </Popconfirm>
          ),
          <Popconfirm
            key="delete"
            title="确定要删除该笔记吗？"
            description="此操作不可恢复，笔记的所有数据将被删除"
            onConfirm={handleDelete}
            okText="确定"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button danger icon={<DeleteOutlined />}>删除</Button>
          </Popconfirm>
        ]}
      />

      <Row gutter={24} className="note-info-row">
        <Col span={6}>
          <Card bordered={false}>
            <Statistic
              title="浏览量"
              value={note.views || 0}
              prefix={<EyeOutlined />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card bordered={false}>
            <Statistic
              title="点赞数"
              value={note.likes || 0}
              prefix={<LikeOutlined />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card bordered={false}>
            <Statistic
              title="评论数"
              value={note.commentsCount || 0}
              prefix={<CommentOutlined />}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card bordered={false}>
            <Statistic
              title="版本数"
              value={versions.length || 1}
              prefix={<HistoryOutlined />}
            />
          </Card>
        </Col>
      </Row>

      <Tabs activeKey={activeTab} onChange={handleTabChange}>
        <TabPane tab="基本信息" key="1">
          <Card>
            <Row gutter={24}>
              <Col span={18}>
                <Descriptions bordered column={2} size="middle">
                  <Descriptions.Item label="ID" span={2}>{note.id}</Descriptions.Item>
                  <Descriptions.Item label={<><UserOutlined /> 作者</>}>
                    {/*
                      修复：后端 Note 模型用的是 `username`（字符串）与 `user_id`，
                      并没有 author 对象。原写法 note.author?.username 恒为 undefined，
                      作者一栏一直是空白。现按真实字段显示，
                      并在有 user_id 时才做可点击跳转。
                    */}
                    <Space>
                      <Avatar size="small" icon={<UserOutlined />} src={note.avatar} />
                      {note.user_id ? (
                        <a onClick={() => navigate(`/users/detail/${note.user_id}`)}>
                          {note.username || note.user_id}
                        </a>
                      ) : (
                        <span>{note.username || "-"}</span>
                      )}
                    </Space>
                  </Descriptions.Item>
                  <Descriptions.Item label={<><FileTextOutlined /> 分类</>}>
                    {note.category_name || '无分类'}
                  </Descriptions.Item>
                  <Descriptions.Item label={<><TagOutlined /> 标签</>} span={2}>
                    {note.tags_list?.length > 0 ? (
                      note.tags_list.map(tag => (
                        <Tag color={tag.color || 'blue'} key={tag.id}>
                          {tag.name}
                        </Tag>
                      ))
                    ) : (
                      <Text type="secondary">无标签</Text>
                    )}
                  </Descriptions.Item>
                  <Descriptions.Item label={<><CalendarOutlined /> 创建时间</>}>
                    {note.created_at}
                  </Descriptions.Item>
                  <Descriptions.Item label={<><CalendarOutlined /> 更新时间</>}>
                    {note.updated_at}
                  </Descriptions.Item>
                </Descriptions>
              </Col>
              <Col span={6}>
                <Card title="笔记状态" size="small">
                  <div style={{ textAlign: 'center' }}>
                    <Badge
                      status={note.status === 'published' ? 'success' : 'warning'}
                      text={
                        <Text style={{ fontSize: '16px' }}>
                          {note.status === 'published' ? '已发布' : '草稿'}
                        </Text>
                      }
                    />
                    <div style={{ marginTop: '16px' }}>
                      {note.status === 'published' ? (
                        <Button
                          icon={<ExclamationCircleOutlined />}
                          onClick={() => handleUpdateStatus('draft')}
                        >
                          隐藏笔记
                        </Button>
                      ) : (
                        <Button
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          onClick={() => handleUpdateStatus('published')}
                        >
                          发布笔记
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </Col>
            </Row>

            <Divider orientation="left">笔记内容</Divider>
            <div className="note-content">
              <Paragraph>
                {note.content}
              </Paragraph>
            </div>
          </Card>
        </TabPane>

        <TabPane tab="版本历史" key="2">
          <Card loading={versionsLoading}>
            {versions.length > 0 ? (
              <Table
                dataSource={versions}
                rowKey="id"
                columns={[
                  {
                    title: '版本号',
                    dataIndex: 'version',
                    key: 'version',
                  },
                  {
                    title: '修改时间',
                    dataIndex: 'createdAt',
                    key: 'createdAt',
                  },
                  {
                    title: '修改者',
                    dataIndex: 'createdBy',
                    key: 'createdBy',
                    render: (user) => user?.username || '-',
                  },
                  {
                    title: '操作',
                    key: 'action',
                    render: (_, record) => (
                      <Space>
                        <Button
                          type="link"
                          size="small"
                          onClick={() => handleViewVersion(record)}
                        >
                          查看此版本
                        </Button>
                        <Button
                          type="link"
                          size="small"
                          disabled={record.is_current || restoringVersionId === record.id}
                          loading={restoringVersionId === record.id}
                          onClick={() => handleRestoreVersion(record)}
                        >
                          {record.is_current ? '当前版本' : '恢复此版本'}
                        </Button>
                      </Space>
                    ),
                  },
                ]}
                pagination={false}
              />
            ) : (
              <Empty description="暂无版本历史记录" />
            )}
          </Card>
        </TabPane>
      </Tabs>

      <Modal
        open={Boolean(versionPreview)}
        title={versionPreview ? `版本 ${versionPreview.version}` : '版本详情'}
        footer={null}
        width={720}
        onCancel={() => setVersionPreview(null)}
      >
        {versionPreview && (
          <>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="版本说明">
                {versionPreview.description || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">
                {versionPreview.createdAt || '-'}
              </Descriptions.Item>
            </Descriptions>
            <Divider orientation="left">版本内容</Divider>
            <Paragraph
              style={{
                whiteSpace: 'pre-wrap',
                maxHeight: 420,
                overflow: 'auto',
                marginBottom: 0,
              }}
            >
              {versionPreview.content || '（空）'}
            </Paragraph>
          </>
        )}
      </Modal>
    </div>
  );
};

export default NoteDetail;
