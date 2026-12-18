"""
用户设置服务
"""

from ..mongodb_models import User, UserSettings

class UserSettingsService:
    """
    处理用户设置的业务逻辑。
    """

    @staticmethod
    def get_user_settings(user: User) -> UserSettings:
        """获取或创建用户的设置对象"""
        settings = UserSettings.objects(user=user).first()
        if settings is None:
            settings = UserSettings(user=user)
            settings.save()
        return settings

    @staticmethod
    def get_notification_preferences(user: User) -> dict:
        """获取用户的通知偏好设置"""
        settings = UserSettingsService.get_user_settings(user)
        # 返回一个副本以防意外修改
        return settings.notification_preferences.copy()

    @staticmethod
    def update_notification_preferences(user: User, preferences_data: dict) -> UserSettings:
        """
        更新用户的通知偏好设置。

        只合并白名单内的类别/渠道；`reminders.quiet_hours` 允许写入
        `{enabled, start, end}`（AUD-D-006），供提醒发送器判断免打扰时段。
        """
        settings = UserSettingsService.get_user_settings(user)

        if not isinstance(preferences_data, dict):
            raise ValueError("Preferences data must be a dictionary.")

        # 整体赋值，确保 MongoEngine 能检测到嵌套 DictField 的变化
        preferences = dict(settings.notification_preferences or {})

        for category, channels in preferences_data.items():
            if category not in preferences or not isinstance(channels, dict):
                continue

            category_preferences = dict(preferences.get(category) or {})
            for channel, value in channels.items():
                if category == 'reminders' and channel == 'quiet_hours':
                    if isinstance(value, dict):
                        quiet_hours = {}
                        if isinstance(value.get('enabled'), bool):
                            quiet_hours['enabled'] = value['enabled']
                        for key in ('start', 'end'):
                            if value.get(key) is None or isinstance(value.get(key), str):
                                quiet_hours[key] = value.get(key)
                        category_preferences['quiet_hours'] = quiet_hours
                elif channel in category_preferences and isinstance(value, bool):
                    category_preferences[channel] = value

            preferences[category] = category_preferences

        settings.notification_preferences = preferences
        settings.save()
        return settings
