from datetime import datetime

from mongoengine import DateTimeField, Document, StringField


class SupportFeedback(Document):
    """用户反馈。独立集合，不复用 AI 消息评分。"""

    FEEDBACK_TYPES = ('bug', 'feature', 'question', 'other')

    user_id = StringField(required=True)
    username = StringField(default='')
    feedback_type = StringField(default='other', choices=FEEDBACK_TYPES)
    content = StringField(required=True, max_length=2000)
    contact = StringField(default='', max_length=200)
    status = StringField(default='open')
    created_at = DateTimeField(default=datetime.utcnow)

    meta = {
        'collection': 'support_feedback',
        'indexes': ['user_id', 'created_at', 'status'],
    }
