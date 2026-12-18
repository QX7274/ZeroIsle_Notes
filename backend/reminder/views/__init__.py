"""
提醒模块视图初始化文件
导入所有视图以便在其他地方直接从reminder.views导入
"""

from .reminder import ReminderViewSet
from .reminder_notification import ReminderNotificationViewSet
from .from_note import create_reminder_from_note
