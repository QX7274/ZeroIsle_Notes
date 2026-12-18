/**
 * Toast辅助工具
 *
 * 提供静态方法来显示Toast通知
 *
 * 使用方法:
 * import { showToast } from '@/components/common/ToastHelper';
 * showToast.success('操作成功');
 * showToast.error('操作失败');
 * showToast.info('提示信息');
 * showToast.warning('警告信息');
 */

// Redux store / uiSlice 在首次真正显示 Toast 时才加载。
// 静态 `import store` 会让所有直接 require 本文件（或引用它的组件）的
// 单测在模块加载阶段就拉起完整 store（含 analytics → native 设备信息），
// 测试环境容易在 teardown 后报错。
let toastRuntime = null;

// UX-02：错误/警告需要更长时间阅读；调用方显式传 duration 时以其为准。
const TOAST_DEFAULT_DURATIONS = Object.freeze({
    success: 3000,
    info: 3000,
    warning: 4000,
    error: 4500,
});

const resolveDuration = (type, duration) => {
    if (duration != null && Number.isFinite(Number(duration))) {
        return Number(duration);
    }
    return TOAST_DEFAULT_DURATIONS[type] || TOAST_DEFAULT_DURATIONS.info;
};

const resolveToastRuntime = () => {
    if (toastRuntime) {
        return toastRuntime;
    }

    try {
        const storeModule = require('../../redux/store');
        const uiSlice = require('../../redux/slices/uiSlice');
        toastRuntime = {
            store: storeModule.default || storeModule,
            showToastAction: uiSlice.showToast,
        };
    } catch (e) {
        console.warn('uiSlice not found, Toast helper will not work');
        toastRuntime = { store: null, showToastAction: null };
    }

    return toastRuntime;
};

/**
 * 显示Toast消息
 * @param {string} message - 消息内容
 * @param {string} type - 消息类型: 'success' | 'error' | 'info' | 'warning'
 * @param {number} duration - 显示时长(毫秒)，默认3000
 */
const show = (message, type = 'info', duration) => {
    const { store, showToastAction } = resolveToastRuntime();

    if (!store || !showToastAction) {
        console.warn('Toast action not available');
        return;
    }

    store.dispatch(showToastAction({
        message,
        type,
        duration: resolveDuration(type, duration),
    }));
};

/**
 * 静态Toast方法集合
 */
export const showToast = {
    /**
     * 显示成功消息
     * @param {string} message - 消息内容
     * @param {number} duration - 显示时长
     */
    success: (message, duration) => show(message, 'success', duration),

    /**
     * 显示错误消息
     * @param {string} message - 消息内容
     * @param {number} duration - 显示时长
     */
    error: (message, duration) => show(message, 'error', duration),

    /**
     * 显示信息消息
     * @param {string} message - 消息内容
     * @param {number} duration - 显示时长
     */
    info: (message, duration) => show(message, 'info', duration),

    /**
     * 显示警告消息
     * @param {string} message - 消息内容
     * @param {number} duration - 显示时长
     */
    warning: (message, duration) => show(message, 'warning', duration),

    /**
     * 通用显示方法
     * @param {string} message - 消息内容
     * @param {string} type - 消息类型
     * @param {number} duration - 显示时长
     */
    show,
};

export default showToast;
