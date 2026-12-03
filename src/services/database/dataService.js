/**
 * 数据服务
 * 提供统一的数据访问接口，封装MongoDB和Realm操作
 */

import { mongoDBService } from './mongoDBAdapter';
import realmService from './realmService';
import { networkService } from '../network/networkService';
import { offlineSyncService } from '../offline/offlineSyncService';
// 直写 Realm 的笔记入口统一打标预览元数据（RISK-LIST-UNTAGGED-001）
import { withPreviewMetadata } from '../../models/utils/notePreview';

import { eventEmitter } from '../utils/eventEmitter';

// 数据事件
export const DATA_EVENTS = {
  DATA_CHANGED: 'data:changed',
  DATA_CREATED: 'data:created',
  DATA_UPDATED: 'data:updated',
  DATA_DELETED: 'data:deleted',
  DATA_SYNCED: 'data:synced',
  DATA_SYNC_FAILED: 'data:sync_failed',
};

class DataService {
  constructor() {
    this.initialized = false;
    this.initializationPromise = null;
  }

  /**
   * 初始化数据服务
   */
  async initialize() {
    if (this.initialized) {return Promise.resolve();}

    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = new Promise(async (resolve, reject) => {
      try {
        // 初始化Realm服务
        await realmService.initialize();

        // 如果在线，初始化MongoDB服务
        if (networkService.isOnline()) {
          await mongoDBService.initialize();
        }

        // 初始化离线同步服务
        await offlineSyncService.initialize();

        this.initialized = true;
        console.info('数据服务初始化成功');
        resolve();
      } catch (error) {
        console.error('数据服务初始化失败', error);
        reject(error);
      }
    });

    return this.initializationPromise;
  }

  /**
   * 初始化数据服务 - 兼容旧版API
   */
  async init() {
    return this.initialize();
  }

  /**
   * 创建文档
   * @param {string} collectionName 集合名称
   * @param {Object} data 文档数据
   * @param {Object} options 选项
   * @returns {Promise<Object>} 创建的文档   */
  async create(collectionName, data, options = {}) {
    try {
      await this.initialize();

      // 准备数据
      const now = new Date();
      const documentId = data._id || realmService.createObjectId();

      const document = {
        _id: documentId,
        ...data,
        created_at: data.created_at || now,
        updated_at: now,
      };

      // 保存到本地数据库
      const localDocument = await realmService.create(collectionName, document);

      // 如果在线，保存到云端
      if (networkService.isOnline() && !options.skipSync) {
        try {
          await mongoDBService.insertOne(collectionName, document);

          // 标记为已同步
          await realmService.update(collectionName, documentId, { is_synced: true });

          // 触发同步事件
          eventEmitter.emit(DATA_EVENTS.DATA_SYNCED, {
            collectionName,
            documentId,
            operation: 'create',
          });
        } catch (syncError) {
          console.error(`同步创建文档失败: ${collectionName}/${documentId}`, syncError);

          // 添加到同步队列
          await offlineSyncService.addToSyncQueue({
            entity_id: documentId,
            entity_type: collectionName,
            operation: 'create',
            data: document,
            user_id: document.user_id || 'current_user',
          });

          // 触发同步失败事件
          eventEmitter.emit(DATA_EVENTS.DATA_SYNC_FAILED, {
            collectionName,
            documentId,
            operation: 'create',
            error: syncError.message,
          });
        }
      } else if (!options.skipSync) {
        // 添加到同步队列
        await offlineSyncService.addToSyncQueue({
          entity_id: documentId,
          entity_type: collectionName,
          operation: 'create',
          data: document,
          user_id: document.user_id || 'current_user',
        });
      }

      // 触发创建事件
      eventEmitter.emit(DATA_EVENTS.DATA_CREATED, {
        collectionName,
        document: localDocument,
      });

      // 触发数据变更事件
      eventEmitter.emit(DATA_EVENTS.DATA_CHANGED, {
        collectionName,
        operation: 'create',
        document: localDocument,
      });

      return localDocument;
    } catch (error) {
      console.error(`创建文档失败: ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 更新文档
   * @param {string} collectionName 集合名称
   * @param {string} id 文档ID
   * @param {Object} data 更新数据
   * @param {Object} options 选项
   * @returns {Promise<Object>} 更新后的文档
   */
  async update(collectionName, id, data, options = {}) {
    try {
      await this.initialize();

      // 准备数据
      const updateData = {
        ...data,
        updated_at: new Date(),
        is_synced: false,
      };

      // 从更新数据中删除不可修改的字段
      delete updateData._id;
      delete updateData.created_at;

      // 更新本地文档
      const updatedDocument = await realmService.update(collectionName, id, updateData);

      // 如果在线，更新云端文档
      if (networkService.isOnline() && !options.skipSync) {
        try {
          await mongoDBService.updateOne(
            collectionName,
            { _id: id },
            { $set: updateData }
          );

          // 标记为已同步
          await realmService.update(collectionName, id, { is_synced: true });

          // 触发同步事件
          eventEmitter.emit(DATA_EVENTS.DATA_SYNCED, {
            collectionName,
            documentId: id,
            operation: 'update',
          });
        } catch (syncError) {
          console.error(`同步更新文档失败: ${collectionName}/${id}`, syncError);

          // 添加到同步队列
          await offlineSyncService.addToSyncQueue({
            entity_id: id,
            entity_type: collectionName,
            operation: 'update',
            data: updateData,
            user_id: updatedDocument.user_id || 'current_user',
          });

          // 触发同步失败事件
          eventEmitter.emit(DATA_EVENTS.DATA_SYNC_FAILED, {
            collectionName,
            documentId: id,
            operation: 'update',
            error: syncError.message,
          });
        }
      } else if (!options.skipSync) {
        // 添加到同步队列
        await offlineSyncService.addToSyncQueue({
          entity_id: id,
          entity_type: collectionName,
          operation: 'update',
          data: updateData,
          user_id: updatedDocument.user_id || 'current_user',
        });
      }

      // 触发更新事件
      eventEmitter.emit(DATA_EVENTS.DATA_UPDATED, {
        collectionName,
        documentId: id,
        document: updatedDocument,
      });

      // 触发数据变更事件
      eventEmitter.emit(DATA_EVENTS.DATA_CHANGED, {
        collectionName,
        operation: 'update',
        documentId: id,
        document: updatedDocument,
      });

      return updatedDocument;
    } catch (error) {
      console.error(`更新文档失败: ${collectionName}/${id}`, error);
      throw error;
    }
  }

  /**
   * 删除文档
   * @param {string} collectionName 集合名称
   * @param {string} id 文档ID
   * @param {Object} options 选项
   * @returns {Promise<boolean>} 是否成功
   */
  async delete(collectionName, id, options = {}) {
    try {
      await this.initialize();

      // 获取文档
      const document = await realmService.findById(collectionName, id);

      if (!document) {
        // 业务语义：目标文档不存在时视为幂等删除完成（非错误）
        return true;
      }

      // 如果是软删除
      if (options.soft !== false) {
        // 更新文档为已删除
        await realmService.update(collectionName, id, {
          is_deleted: true,
          deleted_at: new Date(),
          is_synced: false,
        });

        // 如果在线，更新云端文档
        if (networkService.isOnline() && !options.skipSync) {
          try {
            await mongoDBService.updateOne(
              collectionName,
              { _id: id },
              {
                $set: {
                  is_deleted: true,
                  deleted_at: new Date(),
                },
              }
            );

            // 标记为已同步
            await realmService.update(collectionName, id, { is_synced: true });

            // 触发同步事件
            eventEmitter.emit(DATA_EVENTS.DATA_SYNCED, {
              collectionName,
              documentId: id,
              operation: 'delete',
            });
          } catch (syncError) {
            console.error(`同步删除文档失败: ${collectionName}/${id}`, syncError);

            // 添加到同步队列
            await offlineSyncService.addToSyncQueue({
              entity_id: id,
              entity_type: collectionName,
              operation: 'update',
              data: {
                is_deleted: true,
                deleted_at: new Date(),
              },
              user_id: document.user_id || 'current_user',
            });

            // 触发同步失败事件
            eventEmitter.emit(DATA_EVENTS.DATA_SYNC_FAILED, {
              collectionName,
              documentId: id,
              operation: 'delete',
              error: syncError.message,
            });
          }
        } else if (!options.skipSync) {
          // 添加到同步队列
          await offlineSyncService.addToSyncQueue({
            entity_id: id,
            entity_type: collectionName,
            operation: 'update',
            data: {
              is_deleted: true,
              deleted_at: new Date(),
            },
            user_id: document.user_id || 'current_user',
          });
        }
      } else {
        // 硬删除
        await realmService.delete(collectionName, id);

        // 如果在线，删除云端文档
        if (networkService.isOnline() && !options.skipSync) {
          try {
            await mongoDBService.deleteOne(collectionName, { _id: id });

            // 触发同步事件
            eventEmitter.emit(DATA_EVENTS.DATA_SYNCED, {
              collectionName,
              documentId: id,
              operation: 'delete',
            });
          } catch (syncError) {
            console.error(`同步硬删除文档失败: ${collectionName}/${id}`, syncError);

            // 添加到同步队列
            await offlineSyncService.addToSyncQueue({
              entity_id: id,
              entity_type: collectionName,
              operation: 'delete',
              data: {},
              user_id: document.user_id || 'current_user',
            });

            // 触发同步失败事件
            eventEmitter.emit(DATA_EVENTS.DATA_SYNC_FAILED, {
              collectionName,
              documentId: id,
              operation: 'delete',
              error: syncError.message,
            });
          }
        } else if (!options.skipSync) {
          // 添加到同步队列
          await offlineSyncService.addToSyncQueue({
            entity_id: id,
            entity_type: collectionName,
            operation: 'delete',
            data: {},
            user_id: document.user_id || 'current_user',
          });
        }
      }

      // 触发删除事件
      eventEmitter.emit(DATA_EVENTS.DATA_DELETED, {
        collectionName,
        documentId: id,
      });

      // 触发数据变更事件
      eventEmitter.emit(DATA_EVENTS.DATA_CHANGED, {
        collectionName,
        operation: 'delete',
        documentId: id,
      });

      return true;
    } catch (error) {
      console.error(`删除文档失败: ${collectionName}/${id}`, error);
      throw error;
    }
  }

  /**
   * 查找文档
   * @param {string} collectionName 集合名称
   * @param {Object} query 查询条件
   * @param {Object} options 选项
   * @returns {Promise<Array<Object>>} 文档列表
   */
  async find(collectionName, query = {}, options = {}) {
    try {
      await this.initialize();

      // 默认不包含已删除的文档
      if (query.is_deleted === undefined && !options.includeDeleted) {
        query.is_deleted = { $ne: true };
      }

      // 从本地查询
      const documents = await realmService.find(collectionName, query, options);

      return documents;
    } catch (error) {
      console.error(`查询文档失败: ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 查找单个文档
   * @param {string} collectionName 集合名称
   * @param {Object} query 查询条件
   * @param {Object} options 选项
   * @returns {Promise<Object|null>} 文档或null
   */
  async findOne(collectionName, query = {}, options = {}) {
    try {
      await this.initialize();

      // 默认不包含已删除的文档
      if (query.is_deleted === undefined && !options.includeDeleted) {
        query.is_deleted = { $ne: true };
      }

      // 从本地查询
      const document = await realmService.findOne(collectionName, query, options);

      return document;
    } catch (error) {
      console.error(`查询单个文档失败: ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 根据ID查找文档
   * @param {string} collectionName 集合名称
   * @param {string} id 文档ID
   * @param {Object} options 选项
   * @returns {Promise<Object|null>} 文档或null
   */
  async findById(collectionName, id, options = {}) {
    try {
      await this.initialize();

      // 从本地查询
      const document = await realmService.findById(collectionName, id);

      // 业务语义：软删除文档在默认查询中不可见，返回 null（非错误）
      if (document && document.is_deleted && !options.includeDeleted) {
        return null;
      }

      return document;
    } catch (error) {
      console.error(`根据ID查询文档失败: ${collectionName}/${id}`, error);
      throw error;
    }
  }

  /**
   * 同步数据
   * @param {string} collectionName 集合名称
   * @param {Object} options 选项
   * @returns {Promise<Object>} 同步结果
   */
  async sync(collectionName, options = {}) {
    try {
      await this.initialize();

      // 检查网络连接
      if (!networkService.isOnline()) {
        throw new Error('无网络连接，无法同步，请连接网络后重试');
      }

      // 同步队列
      await offlineSyncService.syncQueue();

      // 如果需要拉取最新数据
      if (options.pull !== false) {
        // 获取最后同步时间
        const lastSyncTime = await this.getLastSyncTime(collectionName);

        // 从云端获取最新数据
        const query = lastSyncTime ? { updated_at: { $gt: lastSyncTime } } : {};
        const cloudDocuments = await mongoDBService.find(collectionName, query);

        // 更新本地数据
        for (const document of cloudDocuments) {
          const localDocument = await realmService.findById(collectionName, document._id);

          if (!localDocument) {
            // 如果本地不存在，创建
            await realmService.create(collectionName, {
              ...document,
              is_synced: true,
            });
          } else if (new Date(document.updated_at) > new Date(localDocument.updated_at)) {
            // 如果云端版本更新，更新本地数据
            await realmService.update(collectionName, document._id, {
              ...document,
              is_synced: true,
            });
          }
        }

        // 更新最后同步时间
        await this.setLastSyncTime(collectionName, new Date());
      }

      return { success: true, message: '同步成功' };
    } catch (error) {
      console.error(`同步数据失败: ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 获取最后同步时间
   *
   * RISK-SYNC-005：集合名统一为 canonical `SyncInfo`（此前写作 `sync_info`，Realm 里并不存在，
   * 一旦被调用必然抛 "Schema not found"）。完成时间读取 `completed_at` 并回退 `synced_at`。
   * @param {string} collectionName 集合名称
   * @returns {Promise<Date|null>} 最后同步时间
   * @private
   */
  async getLastSyncTime(collectionName) {
    try {
      const syncInfo = await realmService.findOne('SyncInfo', { entity_type: collectionName });
      if (!syncInfo) {return null;}
      const stamp = syncInfo.completed_at || syncInfo.synced_at;
      return stamp ? new Date(stamp) : null;
    } catch (error) {
      console.error(`获取最后同步时间失败 ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 设置最后同步时间
   * @param {string} collectionName 集合名称
   * @param {Date} time 同步时间
   * @returns {Promise<boolean>} 是否成功
   * @private
   */
  async setLastSyncTime(collectionName, time) {
    try {
      const syncInfo = await realmService.findOne('SyncInfo', { entity_type: collectionName });

      if (syncInfo) {
        await realmService.update('SyncInfo', syncInfo._id, { completed_at: time, synced_at: time, status: 'synced', updated_at: time });
      } else {
        await realmService.create('SyncInfo', {
          entity_id: `sync_state_${collectionName}`,
          entity_type: collectionName,
          operation: 'sync',
          status: 'synced',
          synced_at: time,
          completed_at: time,
          created_at: time,
          updated_at: time,
        });
      }

      return true;
    } catch (error) {
      console.error(`设置最后同步时间失败 ${collectionName}`, error);
      throw error;
    }
  }

  /**
   * 添加数据事件监听器
   * @param {string} event 事件名称
   * @param {Function} listener 监听器
   * @returns {Function} 移除监听器的函数
   */
  addListener(event, listener) {
    eventEmitter.addListener(event, listener);
    return () => eventEmitter.removeListener(event, listener);
  }

  /**
   * 移除数据事件监听器
   * @param {string} event 事件名称
   * @param {Function} listener 监听器
   */
  removeListener(event, listener) {
    eventEmitter.removeListener(event, listener);
  }

  /**
   * 设置当前用户
   * @param {Object} user 用户信息
   */
  setCurrentUser(user) {
    try {
      this.currentUser = user;
      console.log('设置当前用户:', user.username || user.id);
    } catch (error) {
      console.error('设置当前用户失败:', error);
    }
  }

  /**
   * 获取当前用户
   * @returns {Object|null} 当前用户
   */
  getCurrentUser() {
    return this.currentUser || null;
  }

  /**
   * 获取笔记列表
   * @param {Object} params 查询参数
   * @returns {Promise<Array>} 笔记列表
   */
  async getNotes(params = {}) {
    try {
      await this.initialize();

      // 构建查询条件 - 使用Realm兼容的查询语法
      const query = {}; // 不使用MongoDB风格的查询

      // 如果指定了用户ID，添加到查询条件
      if (params.userId) {
        query.user_id = params.userId;
      }

      // 如果指定了标签，添加到查询条件
      if (params.tag) {
        query.tags = params.tag;
      }

      // 如果指定了分类，添加到查询条件
      if (params.category) {
        query.category = params.category;
      }

      // 如果指定了搜索关键词，我们需要在find方法中手动处理
      // Realm不支持MongoDB风格的$or和$regex查询
      // 这里先不添加到query对象，后面会手动过滤

      // 构建选项
      const options = {
        sort: params.sort || { updated_at: -1 },
        limit: params.limit || 100,
        skip: params.skip || 0,
      };

      // 从本地数据库查询笔记 - 使用正确的模型名称 'Note'
      let notes = [];

      try {
        // 先获取基本查询结果
        notes = await realmService.find('Note', query, options);

        // 如果有搜索关键词，手动过滤结果
        if (params.search && notes.length > 0) {
          const searchTerm = params.search.toLowerCase();
          notes = notes.filter(note =>
            (note.title && note.title.toLowerCase().includes(searchTerm)) ||
            (note.content && note.content.toLowerCase().includes(searchTerm))
          );
        }

        console.log(`查询到${notes.length}条笔记`);
      } catch (queryError) {
        console.error('执行笔记查询失败:', queryError);
        throw queryError;
      }

      return notes;
    } catch (error) {
      console.error('获取笔记列表失败:', error);
      throw error;
    }
  }

  /**
   * 获取单个笔记
   * @param {string} id 笔记ID
   * @returns {Promise<Object|null>} 笔记对象
   */
  async getNote(id) {
    try {
      await this.initialize();

      // 从本地数据库查询笔记 - 使用正确的模型名称 'Note'
      const note = await realmService.findById('Note', id);

      // 业务语义：已软删除笔记默认不可见，返回 null（非错误）
      if (note && note.is_deleted) {
        return null;
      }

      return note;
    } catch (error) {
      console.error(`获取笔记失败: ${id}`, error);
      throw error;
    }
  }

  /**
   * 删除笔记
   * @param {string} id 笔记ID
   * @param {Object} options 选项
   * @returns {Promise<boolean>} 是否成功
   */
  async deleteNote(id, options = {}) {
    try {
      await this.initialize();

      // 调用通用的delete方法，使用'Note'作为集合名称
      return await this.delete('Note', id, options);
    } catch (error) {
      console.error(`删除笔记失败: ${id}`, error);
      throw error;
    }
  }

  /**
   * 同步笔记
   * @param {Array} serverNotes 服务器笔记列表
   * @returns {Promise<boolean>} 是否成功
   */
  async syncNotes(serverNotes) {
    try {
      await this.initialize();

      if (!Array.isArray(serverNotes) || serverNotes.length === 0) {
        console.log('没有需要同步的笔记');
        return true;
      }

      console.log(`开始同步${serverNotes.length}条笔记...`);

      // 获取当前用户
      const currentUser = this.getCurrentUser();
      const userId = currentUser?.id || 'default_user';

      // 遍历服务器笔记
      for (const serverNote of serverNotes) {
        try {
          // 查找本地笔记 - 使用正确的模型名称 'Note'
          const localNote = await realmService.findById('Note', serverNote.id);

          if (!localNote) {
            // 如果本地不存在，创建新笔记 - 使用正确的模型名称 'Note'
            await realmService.create('Note', withPreviewMetadata({
              ...serverNote,
              _id: serverNote.id,
              user_id: userId,
              is_synced: true,
            }));
            console.log(`创建新笔记: ${serverNote.id}`);
          } else if (new Date(serverNote.updated_at) > new Date(localNote.updated_at)) {
            // 如果服务器版本更新，更新本地笔记 - 使用正确的模型名称 'Note'
            await realmService.update('Note', serverNote.id, {
              ...serverNote,
              is_synced: true,
            });
            console.log(`更新笔记: ${serverNote.id}`);
          }
        } catch (noteError) {
          console.error(`同步笔记失败: ${serverNote.id}`, noteError);
          // 继续处理下一条笔记
        }
      }

      console.log('笔记同步完成');
      return true;
    } catch (error) {
      console.error('同步笔记失败:', error);
      throw error;
    }
  }
}

const dataService = new DataService();

module.exports = dataService;
module.exports.default = dataService;
module.exports.dataService = dataService;
module.exports.DataService = DataService;

export default dataService;
