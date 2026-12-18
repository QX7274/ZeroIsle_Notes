 /**
 * 通用组件导出文件
 * 集中导出所有通用组件，方便引用
 */

import Button from './Button';
import Input from './Input';
import Card from './Card';
import Loading from './Loading';
import Toast from './Toast';
import Modal from './Modal';
import RichTextEditor from './RichTextEditor';
import EnhancedRichTextEditor from './EnhancedRichTextEditor';
import MarkdownPreview from './MarkdownPreview';
import AdvancedMarkdownPreview from './AdvancedMarkdownPreview';
import EnhancedMarkdownEditor from './EnhancedMarkdownEditor';
import PerformantMarkdownEditor from './PerformantMarkdownEditor';
import MarkdownEditorIntegration from './MarkdownEditorIntegration';
import MarkdownToolbar from './MarkdownToolbar';
import MarkdownSyntaxHighlighter from './MarkdownSyntaxHighlighter';
import TagSelector from './TagSelector';
import CategorySelector from './CategorySelector';
import NoteShareDialog from './NoteShareDialog';
import OfflineIndicator from './OfflineIndicator';
import OfflineBanner from './OfflineBanner';
import EmptyState from './EmptyState';
import ErrorState from './ErrorState';
import ScreenState, {resolveStateMessage} from './ScreenState';
import Skeleton from './Skeleton';
import ApiTestComponent from './ApiTestComponent';
import SearchBar from './SearchBar';
import IconButton from './IconButton';
import CreateContentModal from './CreateContentModal';
import Typography from './Typography'; // 导入Typography组件
import RenameDialog from './RenameDialog'; // 导入重命名对话框组件
import AllInOneToolbar from './AllInOneToolbar'; // 导入新版通用工具栏组件
const { Text } = Typography;

// 现代UI组件
import GradientButton from './GradientButton';
import GlassCard from './GlassCard';

// 主题相关组件
import ThemeColorPicker from './ThemeColorPicker';

// 动画组件
import AnimatedList from './AnimatedList';

// 性能优化组件
import OptimizedImage from './OptimizedImage';
import VirtualizedList from './VirtualizedList';

// 可访问性组件
import AccessibleButton from './AccessibleButton';

export {
  // 基础组件
  Button,
  Input,
  Card,
  Loading,
  Toast,
  Modal,
  RichTextEditor,
  EnhancedRichTextEditor,
  MarkdownPreview,
  AdvancedMarkdownPreview,
  EnhancedMarkdownEditor,
  PerformantMarkdownEditor,
  MarkdownEditorIntegration,
  MarkdownToolbar,
  MarkdownSyntaxHighlighter,
  TagSelector,
  CategorySelector,
  NoteShareDialog,
  OfflineIndicator,
  EmptyState,
  OfflineBanner,
  ErrorState,
  ScreenState,
  resolveStateMessage,
  Skeleton,
  ApiTestComponent,
  SearchBar,
  IconButton,
  CreateContentModal,
  RenameDialog, // 导出重命名对话框组件
  Text, // 导出Typography组件

  // 现代UI组件
  GradientButton,
  GlassCard,

  // 主题相关组件
  ThemeColorPicker,

  // 动画组件
  AnimatedList,

  // 性能优化组件
  OptimizedImage,
  VirtualizedList,

  // 可访问性组件
  AccessibleButton,

  // 工具栏组件
  AllInOneToolbar,
};
