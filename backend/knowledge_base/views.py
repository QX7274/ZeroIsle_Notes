"""
知识库视图
"""

from rest_framework import viewsets, status, filters
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from mongoengine.queryset.visitor import Q

from knowledge_base.mongodb_models import KnowledgeBase, KnowledgeBaseSnapshot, KnowledgeBaseQuery
from knowledge_base.serializers import (
    KnowledgeBaseSerializer,
    KnowledgeBaseCreateSerializer,
    KnowledgeBaseSnapshotSerializer,
    KnowledgeBaseAskSerializer,
    KnowledgeBaseBuildSerializer,
    KnowledgeBaseImportMarkdownSerializer,
    KnowledgeBaseMemberSerializer,
    KnowledgeBaseMemberAddSerializer,
)
from knowledge_base.services import (
    KnowledgeBaseManagementService,
    KnowledgeBaseBuilderService,
    KnowledgeBaseQAService,
    KnowledgeBaseApplicationService,
)
from common.permissions import IsOwnerOrReadOnly
from common.pagination import StandardResultsSetPagination
from collections import defaultdict
from users.mongodb_models import User as MongoUser
from knowledge_graph.mongodb_models import KnowledgeNode, KnowledgeEdge
from knowledge_graph.serializers.node import (
    KnowledgeNodeSerializer,
    KnowledgeNodeListSerializer,
)


def resolve_mongo_user(request):
    """将 Django auth User 解析为 mongoengine MongoUser。

    知识库文档模型的 owner/members 引用的是 users.mongodb_models.User，
    不能直接与 Django User 比较；生产环境由中间件写入 request.mongo_user，
    测试/其他入口则按 django_user_id（退回 username）查询。
    """
    mongo_user = getattr(request, 'mongo_user', None)
    if mongo_user is not None:
        return mongo_user
    user = getattr(request, 'user', None)
    if user is None or not getattr(user, 'is_authenticated', False):
        return None
    return (
        MongoUser.objects(django_user_id=str(user.id)).first()
        or MongoUser.objects(username=user.username).first()
    )


class IsKnowledgeBaseOwnerOrReadOnly(IsOwnerOrReadOnly):
    """知识库所有者判定（兼容 MongoUser 与 django_user_id 映射）。"""

    def has_object_permission(self, request, view, obj):
        if getattr(obj, 'is_public', False):
            return True
        owner = getattr(obj, 'owner', None)
        mongo_user = resolve_mongo_user(request)
        if owner is not None:
            if mongo_user is not None and getattr(owner, 'id', None) == mongo_user.id:
                return True
            owner_django_id = getattr(owner, 'django_user_id', None)
            if owner_django_id and str(owner_django_id) == str(
                getattr(request.user, 'id', '')
            ):
                return True
        # 成员也可读写
        if mongo_user is not None:
            for member in getattr(obj, 'members', []) or []:
                if getattr(member.user, 'id', None) == mongo_user.id:
                    return True
        return False


class KnowledgeBaseViewSet(viewsets.ModelViewSet):
    """知识库视图集"""
    serializer_class = KnowledgeBaseSerializer
    permission_classes = [IsAuthenticated, IsKnowledgeBaseOwnerOrReadOnly]
    pagination_class = StandardResultsSetPagination
    # 注意：DjangoFilterBackend 依赖 queryset.model，而本项目 queryset 是
    # mongoengine QuerySet（无 model 属性），会抛 AttributeError；因此只启用
    # SearchFilter / OrderingFilter（mongoengine 支持 icontains 与 order_by）。
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ['name', 'description']
    ordering_fields = ['created_at', 'updated_at', 'name', 'node_count']
    ordering = ['-updated_at']

    def get_queryset(self):
        """获取用户有权访问的知识库"""
        mongo_user = resolve_mongo_user(self.request)
        if mongo_user is None:
            return KnowledgeBase.objects.filter(is_public=True, is_deleted=False)
        # 用户可以访问自己的知识库，或作为成员的知识库，或公开的知识库
        return KnowledgeBase.objects.filter(
            (Q(owner=mongo_user) | Q(members__user=mongo_user) | Q(is_public=True)) &
            Q(is_deleted=False)
        )

    def get_serializer_class(self):
        if self.action == 'create':
            return KnowledgeBaseCreateSerializer
        return self.serializer_class

    def get_serializer_context(self):
        """把当前请求的 Mongo 用户注入序列化器，用于输出 my_role。"""
        context = super().get_serializer_context()
        context['mongo_user'] = resolve_mongo_user(self.request)
        return context

    def get_object(self):
        """mongoengine QuerySet 不支持 DRF 的 get_object_or_404（无 model 属性）。"""
        from django.http import Http404

        pk = self.kwargs.get(self.lookup_field or 'pk')
        try:
            obj = KnowledgeBase.objects.get(id=pk, is_deleted=False)
        except Exception:
            raise Http404('知识库不存在')
        self.check_object_permissions(self.request, obj)
        return obj

    def perform_create(self, serializer):
        """创建知识库"""
        mongo_user = resolve_mongo_user(self.request)
        if mongo_user is None:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied('当前用户未完成 Mongo 用户镜像，无法创建知识库')
        service = KnowledgeBaseManagementService()
        service.create_knowledge_base(
            user=mongo_user,
            **serializer.validated_data
        )

    def perform_destroy(self, instance):
        """删除知识库"""
        mongo_user = resolve_mongo_user(self.request)
        service = KnowledgeBaseManagementService()
        service.delete_knowledge_base(instance.id, mongo_user)

    @action(detail=True, methods=['get', 'post'], url_path='members',
            serializer_class=KnowledgeBaseMemberSerializer)
    def members(self, request, pk=None):
        """成员列表 / 添加成员。

        DRF 的两个 @action 若共用同一 url_path（此前 GET 与 POST 分开定义），
        路由会生成两条相同正则，先注册的那条吃掉路径，另一方法恒 405。
        因此这里按 request.method 分派到内部实现。
        """
        if request.method == 'POST':
            return self._add_member(request)
        return self._list_members(request)

    def _list_members(self, request):
        kb = self.get_object()
        serializer = KnowledgeBaseMemberSerializer(kb.members, many=True)
        return Response(serializer.data)

    def _add_member(self, request):
        """向知识库添加一个新成员。

        支持 user_id 或 username 定位用户；权限由服务层按所有者/管理员判定。
        """
        kb = self.get_object()
        mongo_user = resolve_mongo_user(request)
        if mongo_user is None:
            return Response(
                {'detail': '当前用户未完成 Mongo 用户镜像，无法管理成员'},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = KnowledgeBaseMemberAddSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user_id_to_add = (serializer.validated_data.get('user_id') or '').strip()
        username_to_add = (serializer.validated_data.get('username') or '').strip()

        target_user = None
        if user_id_to_add:
            try:
                target_user = MongoUser.objects(id=user_id_to_add).first()
            except Exception:
                # 非 UUID 的输入按「用户不存在」处理，不让格式错误变成 500。
                target_user = None
        if target_user is None and username_to_add:
            target_user = MongoUser.objects(username=username_to_add).first()
        if target_user is None:
            return Response({'detail': '指定的用户不存在'}, status=status.HTTP_404_NOT_FOUND)

        service = KnowledgeBaseManagementService()
        try:
            updated_kb = service.add_member(
                kb=kb,
                adding_user=mongo_user,
                user_to_add_id=str(target_user.id),
                role=serializer.validated_data.get('role', 'viewer'),
                request=request
            )
            response_serializer = KnowledgeBaseMemberSerializer(updated_kb.members, many=True)
            return Response(response_serializer.data, status=status.HTTP_201_CREATED)
        except PermissionError as e:
            return Response({'detail': str(e)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['put', 'delete'], url_path='members/(?P<user_id>[^/.]+)',
            serializer_class=KnowledgeBaseMemberSerializer)
    def member_detail(self, request, pk=None, user_id=None):
        """更新成员角色 / 移除成员（同一路径的 PUT 与 DELETE）。"""
        if request.method == 'DELETE':
            return self._delete_member(request, user_id)
        return self._update_member(request, user_id)

    def _update_member(self, request, user_id):
        kb = self.get_object()
        mongo_user = resolve_mongo_user(request)
        if mongo_user is None:
            return Response(
                {'detail': '当前用户未完成 Mongo 用户镜像，无法管理成员'},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = KnowledgeBaseMemberSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        new_role = serializer.validated_data.get('role')

        if not new_role:
            return Response({'detail': '必须提供新的角色'}, status=status.HTTP_400_BAD_REQUEST)

        service = KnowledgeBaseManagementService()
        try:
            updated_kb = service.update_member_role(
                kb=kb,
                updating_user=mongo_user,
                user_to_update_id=user_id,
                new_role=new_role,
                request=request
            )
            response_serializer = KnowledgeBaseMemberSerializer(updated_kb.members, many=True)
            return Response(response_serializer.data)
        except PermissionError as e:
            return Response({'detail': str(e)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    def _delete_member(self, request, user_id):
        kb = self.get_object()
        mongo_user = resolve_mongo_user(request)
        if mongo_user is None:
            return Response(
                {'detail': '当前用户未完成 Mongo 用户镜像，无法管理成员'},
                status=status.HTTP_403_FORBIDDEN,
            )

        service = KnowledgeBaseManagementService()
        try:
            service.remove_member(
                kb=kb,
                removing_user=mongo_user,
                user_to_remove_id=user_id,
                request=request
            )
            return Response(status=status.HTTP_204_NO_CONTENT)
        except PermissionError as e:
            return Response({'detail': str(e)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], serializer_class=KnowledgeBaseBuildSerializer)
    def build(self, request, pk=None):
        """从笔记构建知识库"""
        kb = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        
        service = KnowledgeBaseBuilderService()
        result = service.build_from_notes(
            kb_id=kb.id,
            user=request.user,
            **serializer.validated_data
        )
        
        if result['success']:
            return Response(result, status=status.HTTP_200_OK)
        return Response(result, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], serializer_class=KnowledgeBaseAskSerializer)
    def ask(self, request, pk=None):
        """向知识库提问"""
        kb = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        
        service = KnowledgeBaseQAService()
        result = service.ask_question(
            kb_id=kb.id,
            user=request.user,
            **serializer.validated_data
        )
        
        if result['success']:
            return Response(result, status=status.HTTP_200_OK)
        return Response(result, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'], serializer_class=KnowledgeBaseImportMarkdownSerializer)
    def import_markdown(self, request, pk=None):
        """从Markdown文件导入"""
        kb = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        
        service = KnowledgeBaseBuilderService()
        result = service.import_from_markdown(
            kb_id=kb.id,
            user=request.user,
            markdown_content=serializer.validated_data['content'],
            source_name=serializer.validated_data['source_name']
        )
        
        if result['success']:
            return Response(result, status=status.HTTP_202_ACCEPTED)
        return Response(result, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['get'])
    def analyze_gaps(self, request, pk=None):
        """分析知识缺口"""
        kb = self.get_object()
        service = KnowledgeBaseApplicationService()
        result = service.identify_knowledge_gaps(kb.id, request.user)
        
        if result['success']:
            return Response(result, status=status.HTTP_200_OK)
        return Response(result, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['get'])
    def analysis(self, request, pk=None):
        """知识库分析报告（知识密度、知识缺口、关键节点）。

        直接基于 KnowledgeNode/KnowledgeEdge 的真实连接关系推导，不调用外部 AI，
        也不使用占位数据。
        """
        kb = self.get_object()
        nodes = list(
            KnowledgeNode.objects.filter(
                properties__knowledge_base_id=str(kb.id), is_deleted=False
            )
        )
        edges = list(
            KnowledgeEdge.objects.filter(
                properties__knowledge_base_id=str(kb.id), is_deleted=False
            )
        )

        connection_counts = defaultdict(int)
        for edge in edges:
            connection_counts[edge.source.id] += 1
            connection_counts[edge.target.id] += 1

        isolated_nodes = [node for node in nodes if connection_counts[node.id] == 0]
        weakly_connected = [
            node
            for node in nodes
            if 0 < connection_counts[node.id] < 2
        ]

        mentions = defaultdict(int)
        for edge in edges:
            if edge.type == 'mentions':
                mentions[edge.source.id] += 1
        low_coverage_notes = [
            node
            for node in nodes
            if node.type == 'note' and mentions[node.id] < 3
        ]

        key_nodes = []
        if nodes:
            max_connections = max(connection_counts.values()) if connection_counts else 0
            ranked = sorted(nodes, key=lambda n: connection_counts[n.id], reverse=True)[:5]
            key_nodes = [
                {
                    'id': str(node.id),
                    'title': node.title,
                    'connections': connection_counts[node.id],
                    'importance': (
                        connection_counts[node.id] / max_connections
                        if max_connections
                        else 0
                    ),
                }
                for node in ranked
            ]

        knowledge_gaps = []
        for node in isolated_nodes:
            knowledge_gaps.append({
                'id': str(node.id),
                'severity': 'high',
                'title': f'孤立节点：{node.title}',
                'description': '该节点与其他节点没有任何连接，建议补充关联概念。',
            })
        for node in weakly_connected:
            knowledge_gaps.append({
                'id': str(node.id),
                'severity': 'medium',
                'title': f'弱连接节点：{node.title}',
                'description': f'该节点仅有 {connection_counts[node.id]} 个连接。',
            })
        for node in low_coverage_notes:
            knowledge_gaps.append({
                'id': str(node.id),
                'severity': 'low',
                'title': f'概念覆盖不足：{node.title}',
                'description': f'该笔记仅关联 {mentions[node.id]} 个概念。',
            })

        total = len(nodes)
        statistics = {
            'total_nodes': total,
            'total_edges': len(edges),
            'isolated_count': len(isolated_nodes),
            'weakly_connected_count': len(weakly_connected),
            'average_connections': (
                sum(connection_counts.values()) / total if total else 0
            ),
        }
        density_score = max(0.0, min(1.0, statistics['average_connections'] / 5.0))

        return Response(
            {
                'success': True,
                'data': {
                    'densityScore': round(density_score, 2),
                    'knowledgeGaps': knowledge_gaps,
                    'keyNodes': key_nodes,
                    'statistics': statistics,
                    'suggestions': [
                        f'补充「{node.title}」的关联概念' for node in isolated_nodes
                    ],
                },
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=['get', 'post'], url_path='nodes')
    def nodes(self, request, pk=None):
        """获取或创建知识库节点。

        节点的知识库归属沿用项目的 properties.knowledge_base_id 约定。
        """
        kb = self.get_object()

        if request.method == 'GET':
            nodes = KnowledgeNode.objects.filter(
                properties__knowledge_base_id=str(kb.id), is_deleted=False
            ).order_by('-created_at')
            serializer = KnowledgeNodeListSerializer(nodes, many=True)
            return Response(serializer.data, status=status.HTTP_200_OK)

        mongo_user = resolve_mongo_user(request)
        if mongo_user is None:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied('当前用户未完成 Mongo 用户镜像，无法创建节点')

        serializer = KnowledgeNodeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        properties = dict(serializer.validated_data.get('properties') or {})
        properties['knowledge_base_id'] = str(kb.id)
        node = KnowledgeNode(
            user=mongo_user,
            title=serializer.validated_data['title'],
            description=serializer.validated_data.get('description', ''),
            type=serializer.validated_data.get('type', 'concept'),
            x=serializer.validated_data.get('x', 0),
            y=serializer.validated_data.get('y', 0),
            color=serializer.validated_data.get('color', ''),
            size=serializer.validated_data.get('size', 20),
            icon=serializer.validated_data.get('icon', ''),
            properties=properties,
            is_public=serializer.validated_data.get('is_public', False),
        )
        node.save()
        return Response(
            KnowledgeNodeSerializer(node).data, status=status.HTTP_201_CREATED
        )

    @action(
        detail=True,
        methods=['put', 'patch'],
        url_path='nodes/(?P<node_id>[^/.]+)',
    )
    def update_node(self, request, pk=None, node_id=None):
        """更新知识库中的指定节点。"""
        kb = self.get_object()
        try:
            node = KnowledgeNode.objects.get(
                id=node_id,
                properties__knowledge_base_id=str(kb.id),
                is_deleted=False,
            )
        except (KnowledgeNode.DoesNotExist, Exception):
            return Response(
                {'success': False, 'message': '节点不存在'}, status=status.HTTP_404_NOT_FOUND
            )

        serializer = KnowledgeNodeSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            if field == 'properties':
                merged = dict(node.properties or {})
                merged.update(value or {})
                merged['knowledge_base_id'] = str(kb.id)
                node.properties = merged
            else:
                setattr(node, field, value)
        node.updated_at = __import__('django.utils.timezone', fromlist=['now']).now()
        node.save()
        return Response(KnowledgeNodeSerializer(node).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='nodes/batch-move')
    def batch_move_nodes(self, request):
        """批量移动节点到另一个知识库"""
        node_ids = request.data.get('node_ids', [])
        target_kb_id = request.data.get('target_kb_id')

        if not node_ids or not target_kb_id:
            return Response({'error': 'node_ids and target_kb_id are required.'}, status=status.HTTP_400_BAD_REQUEST)

        service = KnowledgeBaseManagementService()
        try:
            result = service.batch_move_nodes(request.user, node_ids, target_kb_id, request)
            return Response(result)
        except (PermissionError, ValueError) as e:
            return Response({'error': str(e)}, status=status.HTTP_403_FORBIDDEN)
        except KnowledgeBase.DoesNotExist:
            return Response({'error': 'Target knowledge base not found.'}, status=status.HTTP_404_NOT_FOUND)

    @action(detail=False, methods=['post'], url_path='nodes/batch-archive')
    def batch_archive_nodes(self, request):
        """批量归档节点"""
        node_ids = request.data.get('node_ids', [])
        if not node_ids:
            return Response({'error': 'node_ids are required.'}, status=status.HTTP_400_BAD_REQUEST)

        service = KnowledgeBaseManagementService()
        try:
            result = service.batch_archive_nodes(request.user, node_ids, request)
            return Response(result)
        except (PermissionError, ValueError) as e:
            return Response({'error': str(e)}, status=status.HTTP_403_FORBIDDEN)

    @action(detail=False, methods=['post'], url_path='nodes/batch-delete')
    def batch_delete_nodes(self, request):
        """批量删除节点"""
        node_ids = request.data.get('node_ids', [])
        if not node_ids:
            return Response({'error': 'node_ids are required.'}, status=status.HTTP_400_BAD_REQUEST)

        service = KnowledgeBaseManagementService()
        try:
            result = service.batch_delete_nodes(request.user, node_ids, request)
            return Response(result)
        except (PermissionError, ValueError) as e:
            return Response({'error': str(e)}, status=status.HTTP_403_FORBIDDEN)

