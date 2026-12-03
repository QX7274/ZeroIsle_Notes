from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .mongodb_models import SupportFeedback


class SupportFeedbackView(APIView):
    """提交一条用户反馈。"""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = request.data or {}
        content = str(data.get('content', '')).strip()
        feedback_type = str(data.get('type', 'other')).strip() or 'other'
        contact = str(data.get('contact', '')).strip()

        if not content:
            return Response(
                {'success': False, 'message': '反馈内容不能为空'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(content) > 2000:
            return Response(
                {'success': False, 'message': '反馈内容不能超过 2000 字'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if feedback_type not in SupportFeedback.FEEDBACK_TYPES:
            feedback_type = 'other'

        feedback = SupportFeedback(
            user_id=str(request.user.id),
            username=getattr(request.user, 'username', '') or '',
            feedback_type=feedback_type,
            content=content,
            contact=contact,
        ).save()

        return Response(
            {
                'success': True,
                'data': {
                    'id': str(feedback.id),
                    'status': feedback.status,
                    'created_at': feedback.created_at.isoformat(),
                },
            },
            status=status.HTTP_201_CREATED,
        )
