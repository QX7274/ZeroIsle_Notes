"""notes 路由注册回归：确保 try/except 不会静默漏挂视图集。"""

from django.test import SimpleTestCase
from django.urls import resolve

from notes.views.attachment import NoteAttachmentViewSet
from notes.views.reminder import NoteReminderViewSet
from notes.views.share import NoteShareViewSet
from notes.views.whisper import WhisperModelViewSet, WhisperTrainingDataViewSet


class NoteRouterRegistrationTests(SimpleTestCase):
    def test_share_routes_registered(self):
        match = resolve('/api/v1/notes/shares/')
        self.assertIs(match.func.cls, NoteShareViewSet)

    def test_attachment_routes_registered(self):
        match = resolve('/api/v1/notes/attachments/')
        self.assertIs(match.func.cls, NoteAttachmentViewSet)

    def test_reminder_routes_registered(self):
        match = resolve('/api/v1/notes/reminders/')
        self.assertIs(match.func.cls, NoteReminderViewSet)

    def test_whisper_routes_registered(self):
        self.assertIs(resolve('/api/v1/notes/whisper-models/').func.cls, WhisperModelViewSet)
        self.assertIs(
            resolve('/api/v1/notes/whisper-training-data/').func.cls,
            WhisperTrainingDataViewSet,
        )
