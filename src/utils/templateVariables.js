/**
 * 笔记/自定义命令模板变量（纯函数）。
 *
 * 支持变量：{{date}} {{time}} {{weekday}} {{title}}
 * 例如：`# 会议纪要 {{date}}`、`# {{title}}`。
 */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const pad2 = value => String(value).padStart(2, '0');

const toValidDate = now => {
  const date = now instanceof Date ? now : new Date(now);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

export const formatTemplateDate = (now = new Date()) => {
  const date = toValidDate(now);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

export const formatTemplateTime = (now = new Date()) => {
  const date = toValidDate(now);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

export const formatTemplateWeekday = (now = new Date()) =>
  WEEKDAYS[toValidDate(now).getDay()];

export const TEMPLATE_VARIABLES = [
  { token: '{{date}}', label: '日期 YYYY-MM-DD' },
  { token: '{{time}}', label: '时间 HH:mm' },
  { token: '{{weekday}}', label: '星期' },
  { token: '{{title}}', label: '笔记标题' },
];

/**
 * 应用模板变量；未知变量原样保留。
 * @param {string} template
 * @param {{now?: Date, title?: string}} [context]
 */
export const applyNoteTemplateVariables = (template, { now = new Date(), title = '' } = {}) => {
  const source = template === null || template === undefined ? '' : String(template);
  const resolvedTitle = String(title === null || title === undefined ? '' : title);
  return source
    .replace(/\{\{date\}\}/g, formatTemplateDate(now))
    .replace(/\{\{time\}\}/g, formatTemplateTime(now))
    .replace(/\{\{weekday\}\}/g, formatTemplateWeekday(now))
    .replace(/\{\{title\}\}/g, resolvedTitle);
};

export default {
  TEMPLATE_VARIABLES,
  formatTemplateDate,
  formatTemplateTime,
  formatTemplateWeekday,
  applyNoteTemplateVariables,
};
