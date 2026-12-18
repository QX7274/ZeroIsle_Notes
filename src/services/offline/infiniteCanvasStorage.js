/**
 * 无限画布存储服务 - 提供基于MongoDB的无限画布数据存储功能
 */

import realmService from '../database/realmService';
import {
  buildCanvasRecord,
  canvasFromRecord,
} from '../canvas/canvasRecord';
import { logService } from '../../utils/logService';

class InfiniteCanvasStorage {
  constructor() {
    this.initialized = false;
    this.initializationPromise = null;
    // 运行时 Realm 注册的是 canvases（CanvasCollectionSchema），
    // 不是 models/InfiniteCanvas.js 里的 InfiniteCanvas。
    this.collectionName = 'canvases';
  }

  /**
   * 初始化无限画布存储服务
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

        this.initialized = true;
        console.log('无限画布存储服务初始化成功');
        resolve();
      } catch (error) {
        console.error('无限画布存储服务初始化失败:', error);
        reject(error);
      }
    });

    return this.initializationPromise;
  }

  /**
   * 初始化数据表（兼容旧版本API）
   */
  async initTables() {
    return this.initialize();
  }

  /**
   * 保存画布数据
   * @param {Object} canvasData - 画布数据
   * @returns {Promise<boolean>} 保存是否成功
   */
  async saveCanvas(canvasData) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      if (!canvasData || (!canvasData.id && !canvasData._id)) {
        throw new Error('画布数据无效：缺少ID');
      }

      const canvasId = String(canvasData.id || canvasData._id);

      // 旧版 canvasService 只写 elements、不写 created_at；更新时先读旧记录，
      // 避免把 created_at 重置成当前时间。
      let existing = null;
      try {
        existing = canvasFromRecord(
          await realmService.findById(this.collectionName, canvasId),
        );
      } catch (readError) {
        console.warn('读取旧画布记录失败，按新建处理:', readError?.message || readError);
      }

      const record = buildCanvasRecord(canvasData, existing);
      await realmService.create(this.collectionName, record);

      console.log('画布保存成功:', record.title);
      return true;
    } catch (error) {
      console.error('保存画布失败:', error);
      logService.error('保存画布失败', { error: error.message, canvasId: canvasData?.id });
      throw error;
    }
  }

  /**
   * 获取画布数据
   * @param {string} canvasId - 画布ID
   * @returns {Promise<Object|null>} 画布数据
   */
  async getCanvas(canvasId) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      if (!canvasId) {
        throw new Error('画布ID不能为空');
      }

      const canvas = canvasFromRecord(
        await realmService.findById(this.collectionName, String(canvasId)),
      );

      if (canvas) {
        console.log('获取画布成功:', canvas.title);
        return canvas;
      } else {
        console.log('画布不存在:', canvasId);
        return null;
      }
    } catch (error) {
      console.error('获取画布失败:', error);
      logService.error('获取画布失败', { error: error.message, canvasId });
      throw error;
    }
  }

  /**
   * 获取所有画布
   * @returns {Promise<Array>} 画布列表
   */
  async getCanvases() {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      const records = await realmService.find(
        this.collectionName,
        { is_deleted: false },
        { sort: { field: 'updated_at', ascending: false } },
      );

      // 按更新时间排序（find 已下推排序，这里保留 JS 兜底以兼容旧 mock/实现）
      const sortedCanvases = records
        .map(canvasFromRecord)
        .sort((a, b) => {
          const timeA = new Date(a.updated_at || a.created_at || 0);
          const timeB = new Date(b.updated_at || b.created_at || 0);
          return timeB - timeA;
        });

      console.log(`获取到 ${sortedCanvases.length} 个画布`);
      return sortedCanvases;
    } catch (error) {
      console.error('获取画布列表失败:', error);
      logService.error('获取画布列表失败', { error: error.message });
      throw error;
    }
  }

  /**
   * 删除画布
   * @param {string} canvasId - 画布ID
   * @returns {Promise<boolean>} 删除是否成功
   */
  async deleteCanvas(canvasId) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      if (!canvasId) {
        throw new Error('画布ID不能为空');
      }

      await realmService.deleteById(this.collectionName, String(canvasId));

      console.log('画布删除成功:', canvasId);
      return true;
    } catch (error) {
      console.error('删除画布失败:', error);
      logService.error('删除画布失败', { error: error.message, canvasId });
      throw error;
    }
  }

  /**
   * 更新画布数据
   * @param {string} canvasId - 画布ID
   * @param {Object} updateData - 更新的数据
   * @returns {Promise<boolean>} 更新是否成功
   */
  async updateCanvas(canvasId, updateData) {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      if (!canvasId || !updateData) {
        throw new Error('画布ID和更新数据不能为空');
      }

      const id = String(canvasId);
      const existing = canvasFromRecord(
        await realmService.findById(this.collectionName, id),
      );

      if (!existing) {
        throw new Error(`画布不存在：${canvasId}`);
      }

      // 合并更新，保留旧记录里的 elements/paths/created_at 等未显式传入的字段。
      const merged = {
        ...existing,
        ...updateData,
        id,
        _id: id,
      };
      const record = buildCanvasRecord(merged, existing);

      await realmService.update(this.collectionName, id, record);

      console.log('画布更新成功:', canvasId);
      return true;
    } catch (error) {
      console.error('更新画布失败:', error);
      logService.error('更新画布失败', { error: error.message, canvasId });
      throw error;
    }
  }

  /**
   * 清空所有画布数据
   * @returns {Promise<boolean>} 清空是否成功
   */
  async clearAllCanvases() {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      const records = await realmService.find(this.collectionName);
      for (const record of records) {
        await realmService.deleteById(this.collectionName, record._id);
      }

      console.log('所有画布数据已清空');
      return true;
    } catch (error) {
      console.error('清空画布数据失败:', error);
      logService.error('清空画布数据失败', { error: error.message });
      throw error;
    }
  }

  /**
   * 获取画布数量
   * @returns {Promise<number>} 画布数量
   */
  async getCanvasCount() {
    try {
      if (!this.initialized) {
        await this.initialize();
      }

      const canvases = await this.getCanvases();
      return canvases.length;
    } catch (error) {
      console.error('获取画布数量失败:', error);
      throw error;
    }
  }
}

// 导出单例
const infiniteCanvasStorage = new InfiniteCanvasStorage();
export default infiniteCanvasStorage;
