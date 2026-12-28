/**
 * 全局命令执行器：把命令的 action 描述落到真实服务与导航。
 *
 * - createTextNote / openDailyNote / create-note-from-template 可直接在任意页面执行；
 * - 需要首页弹窗状态的动作（手写样式/模板选择/画布样式/闪念速记/视图筛选）
 *   通过 commandBus 派发给 HomeScreen，Home 未挂载时自动排队；
 * - 导航统一走 navigationRef，支持 HomeStack 路由、Tab 切换与 Profile 嵌套路由。
 */
import { navigate, navigateHomeStackScreen } from '../../navigation/navigationRef';
import { createBlankTextNote } from '../notes/textNoteService';
import { openOrCreateDailyNote } from '../notes/dailyNoteService';
import { applyNoteTemplateVariables } from '../../utils/templateVariables';
import { dispatchHomeCommand } from './commandBus';
import Clipboard from '@react-native-clipboard/clipboard';

const dispatchAddNote = note => {
  if (!note) {
    return;
  }
  try {
    // 懒加载避免命令模块在单测导入阶段拉起完整 Redux store。
    const storeModule = require('../../redux/store');
    const notesModule = require('../../redux/slices/notesSlice');
    const store = storeModule.default || storeModule;
    if (store && typeof store.dispatch === 'function' && notesModule.addNote) {
      store.dispatch(notesModule.addNote(note));
    }
  } catch (error) {
    // Redux 不可用时首页聚焦会重新加载，不影响创建本身。
  }
};

const goHomeAndDispatch = action => {
  navigate('MainTabs', {
    screen: 'HomeStack',
    params: { screen: 'Home' },
  });
  dispatchHomeCommand(action);
};

const openCreatedNote = (created, fallbackTitle) => {
  if (!created || !created.id) {
    throw new Error('创建笔记失败：服务未返回笔记 ID');
  }
  if (created.note) {
    dispatchAddNote(created.note);
  }
  navigateHomeStackScreen('NoteEditor', {
    noteId: created.id,
    title: created.title || fallbackTitle || '未命名笔记',
  });
};

/**
 * 执行一条命令；失败时抛出错误（由 Host 展示提示）。
 * @param {Object} command
 * @param {{now?: Date}} [options]
 */
export const executeCommand = async (command, options = {}) => {
  const action = command && command.action;
  if (!action || !action.type) {
    throw new Error('无效的命令');
  }

  if (action.type === 'create-note-from-template') {
    const template = action.template || {};
    const now = options.now || new Date();
    const title =
      applyNoteTemplateVariables(template.title || '', {
        now,
        title: template.title || '',
      }).trim() || '未命名笔记';
    const content = applyNoteTemplateVariables(template.content || '', {
      now,
      title,
    });
    const created = await createBlankTextNote({
      title,
      content,
      noteType: 'markdown',
      tags: Array.isArray(template.tags) ? template.tags : [],
    });
    openCreatedNote(created, title);
    return { handled: true };
  }

  if (action.type === 'handler') {
    const handler = action.handler;
    if (handler === 'createTextNote') {
      const created = await createBlankTextNote({});
      openCreatedNote(created, created.title);
      return { handled: true };
    }
    if (handler === 'openDailyNote') {
      const result = await openOrCreateDailyNote({ now: options.now || new Date() });
      if (result.created && result.note) {
        dispatchAddNote(result.note);
      }
      if (!result.id) {
        throw new Error('今日笔记缺少笔记 ID');
      }
      navigateHomeStackScreen('NoteEditor', {
        noteId: result.id,
        title: result.title,
      });
      return { handled: true };
    }
    if (handler === 'createFromClipboard') {
      let rawText = '';
      try {
        rawText = await Promise.resolve(
          typeof Clipboard.getString === 'function' ? Clipboard.getString() : '',
        );
      } catch (clipboardError) {
        throw new Error('读取剪贴板失败，请手动粘贴');
      }
      const text = String(rawText === null || rawText === undefined ? '' : rawText).trim();
      if (!text) {
        throw new Error('剪贴板为空');
      }
      const now = options.now || new Date();
      const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
      const fallbackTitle = `剪贴板笔记 ${applyNoteTemplateVariables('{{date}} {{time}}', { now })}`;
      const title = (firstLine || fallbackTitle).slice(0, 60).trim() || fallbackTitle;
      const created = await createBlankTextNote({
        title,
        content: text,
        noteType: 'markdown',
      });
      openCreatedNote(created, title);
      return { handled: true };
    }
    // Home 弹窗类动作：切回首页后由 HomeScreen 订阅执行。
    goHomeAndDispatch({ type: 'handler', handler });
    return { handled: true };
  }

  if (action.type === 'home-route') {
    navigateHomeStackScreen(action.route);
    return { handled: true };
  }

  if (action.type === 'open-search') {
    const query = String(action.query === null || action.query === undefined ? '' : action.query).trim();
    navigateHomeStackScreen('Search', query ? { query } : undefined);
    return { handled: true };
  }

  if (action.type === 'home-filter') {
    goHomeAndDispatch({ type: 'home-filter', filter: action.filter });
    return { handled: true };
  }

  if (action.type === 'tab') {
    navigate('MainTabs', { screen: action.tab });
    return { handled: true };
  }

  if (action.type === 'tab-route') {
    navigate('MainTabs', {
      screen: action.tab,
      params: action.route ? { screen: action.route } : undefined,
    });
    return { handled: true };
  }

  throw new Error(`不支持的命令类型：${action.type}`);
};

export default { executeCommand };
