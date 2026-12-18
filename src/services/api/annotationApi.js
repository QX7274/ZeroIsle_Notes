/**
 * 注释API服务
 * 提供PDF注释相关的API调用
 */

import instance from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import { API_ENDPOINTS } from '../../constants/api';
import realmService from '../database/realmService';
import networkService from '../network/networkService';
import {
  isServerUuid,
  resolveAnnotationNoteServerId,
  buildAnnotationServerPayload,
  buildAnnotationUpdatePayload,
  loadAnnotationIdMap,
} from '../notes/annotationSync';

const resolveNoteId = (annotationData) => annotationData?.note_id || annotationData?.noteId || annotationData?.note?.id;

/**
 * 获取笔记的所有注释
 * @param {string} noteId - 笔记ID
 * @returns {Promise} - 返回注释列表
 */
export const getAnnotationsByNote = async (noteId) => {
  try {
    // 检查网络状态
    const status = await networkService.checkConnectionState();

    if (!status?.isOnline) {
      // 离线模式：从本地存储获取
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      const annotations = item.length > 0 ? JSON.parse(item[0].value) : [];

      return {
        success: true,
        data: annotations,
        fromCache: true,
      };
    }

    // 在线模式：从服务器获取（本地笔记 id 需映射为服务端 UUID）
    const serverNoteId = resolveAnnotationNoteServerId(noteId) || noteId;
    const response = await instance.get(`${API_ENDPOINTS.NOTES.ANNOTATIONS}by_note/?note_id=${serverNoteId}`);

    // 保存到本地存储
    const realm = await realmService.getRealm();
    realm.write(() => {
      const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      if (existingItem.length > 0) {
        existingItem[0].value = JSON.stringify(unwrapResponse(response));
        existingItem[0].updated_at = new Date();
      } else {
        realm.create('StorageItem', {
          key: `annotations_${noteId}`,
          value: JSON.stringify(unwrapResponse(response)),
          createdAt: new Date(),
          updated_at: new Date(),
        });
      }
    });

    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 获取笔记特定页面的注释
 * @param {string} noteId - 笔记ID
 * @param {number} page - 页码
 * @returns {Promise} - 返回注释列表
 */
export const getAnnotationsByPage = async (noteId, page) => {
  try {
    // 检查网络状态
    const status = await networkService.checkConnectionState();

    if (!status?.isOnline) {
      // 离线模式：从本地存储获取
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      const annotations = item.length > 0 ? JSON.parse(item[0].value) : [];
      const pageAnnotations = annotations.filter(annotation => annotation.page === page);

      return {
        success: true,
        data: pageAnnotations,
        fromCache: true,
      };
    }

    // 在线模式：从服务器获取（本地笔记 id 需映射为服务端 UUID）
    const serverNoteId = resolveAnnotationNoteServerId(noteId) || noteId;
    const response = await instance.get(`${API_ENDPOINTS.NOTES.ANNOTATIONS}by_page/?note_id=${serverNoteId}&page=${page}`);

    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 创建注释
 * @param {Object} annotationData - 注释数据
 * @returns {Promise} - 返回创建结果
 */
export const createAnnotation = async (annotationData) => {
  try {
    const noteId = resolveNoteId(annotationData);
    if (!noteId) {
      throw new Error('createAnnotation 缺少 noteId，无法维护本地注释缓存');
    }

    // 检查网络状态
    const status = await networkService.checkConnectionState();

    if (!status?.isOnline) {
      // 离线模式：添加到待处理操作
      const annotation = { ...annotationData, id: realmService.createObjectId() };

      const realm = await realmService.getRealm();
      // RISK-SYNC-005：OfflineQueue 只能使用 canonical 字段（_id/entity_id/entity_type/
      // operation/data/status/created_at/updated_at）。旧的 type/data(对象)/timestamp 写法
      // 会在真机上因缺主键与类型不符直接抛错。
      realm.write(() => {
        const now = new Date();
        realm.create('OfflineQueue', {
          _id: realmService.createObjectId(),
          entity_id: String(annotation.id),
          entity_type: 'annotation',
          operation: 'create',
          data: JSON.stringify(annotation),
          status: 'pending',
          retry_count: 0,
          created_at: now,
          updated_at: now,
          user_id: null,
        });
      });

      // 添加到本地存储
      realm.write(() => {
        const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
        const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
        annotations.push(annotation);
        if (existingItem.length > 0) {
          existingItem[0].value = JSON.stringify(annotations);
          existingItem[0].updated_at = new Date();
        } else {
          realm.create('StorageItem', {
            key: `annotations_${noteId}`,
            value: JSON.stringify(annotations),
            createdAt: new Date(),
            updated_at: new Date(),
          });
        }
      });

      return {
        success: true,
        data: annotation,
        fromCache: true,
      };
    }

    // 在线模式：发送到服务器（服务端要求 note 为 UUID，字段为 snake_case）
    const response = await instance.post(
      API_ENDPOINTS.NOTES.ANNOTATIONS,
      buildAnnotationServerPayload(annotationData)
    );

    // 保存到本地存储
    const realm = await realmService.getRealm();
    realm.write(() => {
      const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
      annotations.push(unwrapResponse(response));
      if (existingItem.length > 0) {
        existingItem[0].value = JSON.stringify(annotations);
        existingItem[0].updated_at = new Date();
      } else {
        realm.create('StorageItem', {
          key: `annotations_${noteId}`,
          value: JSON.stringify(annotations),
          createdAt: new Date(),
          updated_at: new Date(),
        });
      }
    });

    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 更新注释
 * @param {string} id - 注释ID
 * @param {Object} annotationData - 注释数据
 * @returns {Promise} - 返回更新结果
 */
export const updateAnnotation = async (id, annotationData, noteIdParam) => {
  try {
    const noteId = noteIdParam || resolveNoteId(annotationData);
    if (!noteId) {
      throw new Error('updateAnnotation 缺少 noteId，无法维护本地注释缓存');
    }

    // 检查网络状态
    const status = await networkService.checkConnectionState();
    const realm = await realmService.getRealm();
    // 本地创建的注释在 create 成功前没有服务端 UUID；此时即使在线也只排队，
    // 否则 PATCH `local-*` 必然 404（NA-SYNC-14）。
    const idMap = loadAnnotationIdMap(realm);
    const serverAnnotationId = String(idMap[String(id)] || id);

    if (!status?.isOnline || !isServerUuid(serverAnnotationId)) {
      // 离线 / 尚未上行：添加到待处理操作
      realm.write(() => {
        const now = new Date();
        realm.create('OfflineQueue', {
          _id: realmService.createObjectId(),
          entity_id: String(id),
          entity_type: 'annotation',
          operation: 'update',
          data: JSON.stringify({ ...annotationData, id }),
          status: 'pending',
          retry_count: 0,
          created_at: now,
          updated_at: now,
          user_id: null,
        });
      });

      // 更新本地存储
      realm.write(() => {
        const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
        const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
        const index = annotations.findIndex(ann => ann.id === id);
        if (index >= 0) {
          annotations[index] = { ...annotations[index], ...annotationData };
          if (existingItem.length > 0) {
            existingItem[0].value = JSON.stringify(annotations);
            existingItem[0].updated_at = new Date();
          } else {
            realm.create('StorageItem', {
              key: `annotations_${noteId}`,
              value: JSON.stringify(annotations),
              createdAt: new Date(),
              updated_at: new Date(),
            });
          }
        }
      });

      return {
        success: true,
        data: { ...annotationData, id },
        fromCache: true,
      };
    }

    // 在线模式：发送到服务器（PATCH 只提交改过的字段）
    const response = await instance.patch(
      `${API_ENDPOINTS.NOTES.ANNOTATIONS}${serverAnnotationId}/`,
      buildAnnotationUpdatePayload({ ...annotationData, id })
    );

    // 更新本地存储
    realm.write(() => {
      const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
      const index = annotations.findIndex(ann => ann.id === id || ann.id === serverAnnotationId);
      if (index >= 0) {
        annotations[index] = { ...annotations[index], ...unwrapResponse(response) };
        if (existingItem.length > 0) {
          existingItem[0].value = JSON.stringify(annotations);
          existingItem[0].updated_at = new Date();
        } else {
          realm.create('StorageItem', {
            key: `annotations_${noteId}`,
            value: JSON.stringify(annotations),
            createdAt: new Date(),
            updated_at: new Date(),
          });
        }
      }
    });

    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 删除注释
 * @param {string} id - 注释ID
 * @returns {Promise} - 返回删除结果
 */
export const deleteAnnotation = async (id, noteId) => {
  try {
    if (!noteId) {
      throw new Error('deleteAnnotation 缺少 noteId，无法维护本地注释缓存');
    }

    // 检查网络状态
    const status = await networkService.checkConnectionState();
    const realm = await realmService.getRealm();
    const idMap = loadAnnotationIdMap(realm);
    const serverAnnotationId = String(idMap[String(id)] || id);

    if (!status?.isOnline || !isServerUuid(serverAnnotationId)) {
      // 离线 / 尚未上行：添加到待处理操作
      realm.write(() => {
        const now = new Date();
        realm.create('OfflineQueue', {
          _id: realmService.createObjectId(),
          entity_id: String(id),
          entity_type: 'annotation',
          operation: 'delete',
          data: JSON.stringify({ id }),
          status: 'pending',
          retry_count: 0,
          created_at: now,
          updated_at: now,
          user_id: null,
        });
      });

      // 从本地存储删除
      realm.write(() => {
        const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
        const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
        const filteredAnnotations = annotations.filter(ann => ann.id !== id);
        if (existingItem.length > 0) {
          existingItem[0].value = JSON.stringify(filteredAnnotations);
          existingItem[0].updated_at = new Date();
        } else {
          realm.create('StorageItem', {
            key: `annotations_${noteId}`,
            value: JSON.stringify(filteredAnnotations),
            createdAt: new Date(),
            updated_at: new Date(),
          });
        }
      });

      return {
        success: true,
        fromCache: true,
      };
    }

    // 在线模式：发送到服务器
    await instance.delete(`${API_ENDPOINTS.NOTES.ANNOTATIONS}${serverAnnotationId}/`);

    // 从本地存储删除
    realm.write(() => {
      const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
      const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
      const filteredAnnotations = annotations.filter(
        ann => ann.id !== id && ann.id !== serverAnnotationId
      );
      if (existingItem.length > 0) {
        existingItem[0].value = JSON.stringify(filteredAnnotations);
        existingItem[0].updated_at = new Date();
      } else {
        realm.create('StorageItem', {
          key: `annotations_${noteId}`,
          value: JSON.stringify(filteredAnnotations),
          createdAt: new Date(),
          updated_at: new Date(),
        });
      }
    });

    return {
      success: true,
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 批量创建注释
 * @param {Array} annotations - 注释数组
 * @returns {Promise} - 返回创建结果
 */
export const batchCreateAnnotations = async (annotations) => {
  try {
    const noteId = resolveNoteId(annotations?.[0]);
    if (!noteId) {
      throw new Error('batchCreateAnnotations 缺少 noteId，无法维护本地注释缓存');
    }

    // 检查网络状态
    const status = await networkService.checkConnectionState();

    if (!status?.isOnline) {
      // 离线模式：添加到待处理操作
      const annotationsWithIds = annotations.map(annotation => ({
        ...annotation,
        id: realmService.createObjectId(),
      }));

      const realm = await realmService.getRealm();
      realm.write(() => {
        const now = new Date();
        realm.create('OfflineQueue', {
          _id: realmService.createObjectId(),
          entity_id: String(noteId),
          entity_type: 'annotation',
          operation: 'batch_create',
          data: JSON.stringify(annotationsWithIds),
          status: 'pending',
          retry_count: 0,
          created_at: now,
          updated_at: now,
          user_id: null,
        });
      });

      // 添加到本地存储
      await Promise.all(annotationsWithIds.map(async (annotation) => {
        const realm = await realmService.getRealm();
        realm.write(() => {
          const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
          const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
          annotations.push(annotation);
          if (existingItem.length > 0) {
            existingItem[0].value = JSON.stringify(annotations);
            existingItem[0].updated_at = new Date();
          } else {
            realm.create('StorageItem', {
              key: `annotations_${noteId}`,
              value: JSON.stringify(annotations),
              createdAt: new Date(),
              updated_at: new Date(),
            });
          }
        });
      }));

      return {
        success: true,
        data: annotationsWithIds,
        fromCache: true,
      };
    }

    // 在线模式：发送到服务器（逐条转换服务端字段与笔记 UUID）
    const response = await instance.post(`${API_ENDPOINTS.NOTES.ANNOTATIONS}batch/`, {
      annotations: annotations.map(annotation => buildAnnotationServerPayload(annotation)),
    });

    // 保存到本地存储
    await Promise.all(unwrapResponse(response).created.map(async (annotation) => {
      const realm = await realmService.getRealm();
      realm.write(() => {
        const existingItem = realm.objects('StorageItem').filtered(`key = "annotations_${noteId}"`);
        const annotations = existingItem.length > 0 ? JSON.parse(existingItem[0].value) : [];
        annotations.push(annotation);
        if (existingItem.length > 0) {
          existingItem[0].value = JSON.stringify(annotations);
          existingItem[0].updated_at = new Date();
        } else {
          realm.create('StorageItem', {
            key: `annotations_${noteId}`,
            value: JSON.stringify(annotations),
            createdAt: new Date(),
            updated_at: new Date(),
          });
        }
      });
    }));

    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

const annotationApi = {
  getAnnotationsByNote,
  getAnnotationsByPage,
  createAnnotation,
  updateAnnotation,
  deleteAnnotation,
  batchCreateAnnotations,
};

export default annotationApi;
