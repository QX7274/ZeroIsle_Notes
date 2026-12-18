"""AUD-E-007 回归：仅群组创建者可解散群组，解散时同步停用成员。"""

from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase
from rest_framework import status

from groups.views import GroupViewSet


class GroupDissolveContractTests(SimpleTestCase):
    def setUp(self):
        self.mongo_user = SimpleNamespace(id='mongo-user-1', username='creator')
        self.request = SimpleNamespace(
            user=SimpleNamespace(is_authenticated=True),
            mongo_user=self.mongo_user,
        )

    @mock.patch('groups.views.GroupMember.objects')
    @mock.patch('groups.views._is_group_creator', return_value=True)
    @mock.patch('groups.views._get_request_mongo_user')
    def test_creator_can_dissolve_group(
        self, get_mongo_user, _is_creator, group_member_objects
    ):
        get_mongo_user.return_value = self.mongo_user
        group = mock.Mock()
        view = GroupViewSet()
        view.get_object = mock.Mock(return_value=group)

        response = view.destroy(self.request)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(group.is_active)
        group.save.assert_called_once()
        group_member_objects.filter.return_value.update.assert_called_once_with(
            is_active=False
        )

    @mock.patch('groups.views.GroupMember.objects')
    @mock.patch('groups.views._is_group_creator', return_value=False)
    @mock.patch('groups.views._get_request_mongo_user')
    def test_non_creator_cannot_dissolve_group(
        self, get_mongo_user, _is_creator, group_member_objects
    ):
        get_mongo_user.return_value = self.mongo_user
        group = mock.Mock()
        view = GroupViewSet()
        view.get_object = mock.Mock(return_value=group)

        response = view.destroy(self.request)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        group.save.assert_not_called()
        group_member_objects.filter.assert_not_called()
