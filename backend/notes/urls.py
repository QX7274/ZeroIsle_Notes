"""笔记应用URL配置"""

from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views.realm_note import RealmNoteViewSet
from .views.realm_category import RealmCategoryViewSet
from .views.realm_tag import RealmTagViewSet
from .views.annotation import AnnotationViewSet
from .views.drawing_path import DrawingPathViewSet

# 其余视图集（直接按模块导入；不经过 notes.views.__init__ 的 try/except，
# 否则某个视图导入失败会静默跳过后续路由）
from .views.share import NoteShareViewSet
from .views.version import NoteVersionViewSet
from .views.attachment import NoteAttachmentViewSet
from .views.comment import NoteCommentViewSet
from .views.collaboration import NoteCollaborationViewSet
from .views.template import NoteTemplateViewSet
from .views.backup import NoteBackupViewSet
from .views.reminder import NoteReminderViewSet
from .views.recovery import NoteRecoveryView
from .views.whisper import WhisperModelViewSet, WhisperTrainingDataViewSet

router = DefaultRouter()
# 使用MongoDB Realm视图集
router.register(r'notes', RealmNoteViewSet, basename='note')
router.register(r'categories', RealmCategoryViewSet, basename='category')
router.register(r'tags', RealmTagViewSet, basename='tag')
router.register(r'annotations', AnnotationViewSet, basename='annotation')
router.register(r'drawing-paths', DrawingPathViewSet, basename='drawing-path')

router.register(r'shares', NoteShareViewSet, basename='share')
router.register(r'versions', NoteVersionViewSet, basename='version')
router.register(r'attachments', NoteAttachmentViewSet, basename='attachment')
router.register(r'comments', NoteCommentViewSet, basename='comment')
router.register(r'collaborations', NoteCollaborationViewSet, basename='collaboration')
router.register(r'templates', NoteTemplateViewSet, basename='template')
router.register(r'backups', NoteBackupViewSet, basename='backup')
router.register(r'reminders', NoteReminderViewSet, basename='reminder')
router.register(r'whisper-models', WhisperModelViewSet, basename='whisper-model')
router.register(r'whisper-training-data', WhisperTrainingDataViewSet, basename='whisper-training-data')

urlpatterns = [
    path('recovery/', NoteRecoveryView.as_view(), name='note-recovery'),
    path('', include(router.urls)),
]