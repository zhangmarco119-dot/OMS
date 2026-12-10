import { createUuid } from '../../lib/uuid';
import type { ProductCategoryCode } from '../products/productCategories';
import type { TaskTemplateDraft } from '../task-templates/templateForm';
import type {
  TaskAudience,
  V2TaskCompletionMode,
  V2TaskRelatedContentType,
  V2TaskScheduleFields,
} from '../../services/v2-tasks.service';
import type { TaskContentDraft } from './taskContent';
import type { TaskPreviewGroup } from './TaskStructurePreview';

const STORAGE_KEY = 'storehub:v2-task-duplicate-draft';

export interface TaskDuplicatePublishDraft {
  completionMode: V2TaskCompletionMode;
  content: TaskContentDraft;
  creationMode: 'single' | 'recurring';
  inventoryCategoryCodes: ProductCategoryCode[];
  inventoryLinkEnabled: boolean;
  managerReviewEnabled: boolean;
  profileIds: string[];
  relatedContentId: string;
  relatedContentType: 'none' | V2TaskRelatedContentType;
  scheduleFields?: V2TaskScheduleFields;
  sourceName: string;
  sourceTemplateId: string | null;
  sourceType: 'task' | 'schedule';
  storeIds: string[];
  targetAudiences: TaskAudience[];
}

export const makeCopyName = (name: string) => {
  const trimmed = name.trim() || '未命名任务';
  if (/（副本(?:\s*\d+)?）$/.test(trimmed)) return trimmed;
  return `${trimmed}（副本）`;
};

export const cloneTemplateDraftForCopy = (source: TaskTemplateDraft): TaskTemplateDraft => ({
  ...source,
  groups: source.groups.map((group) => ({
    ...group,
    id: createUuid(),
    items: group.items.map((item) => ({
      ...item,
      id: createUuid(),
      referenceImagePath: item.referenceImagePaths[0] ?? item.referenceImagePath ?? null,
      referenceImagePaths: [...item.referenceImagePaths],
      referenceImageUrl: item.referenceImageUrls[0] ?? item.referenceImageUrl ?? null,
      referenceImageUrls: [...item.referenceImageUrls],
    })),
  })),
  id: null,
  name: makeCopyName(source.name),
  storeIds: [...source.storeIds],
});

export const cloneTaskContentForCopy = (source: TaskContentDraft): TaskContentDraft => ({
  ...source,
  groups: source.groups.map((group) => ({
    ...group,
    id: createUuid(),
    items: group.items.map((item) => ({
      ...item,
      id: createUuid(),
      raw: {},
      referenceImagePaths: [...item.referenceImagePaths],
      referenceImageUrls: [...item.referenceImageUrls],
    })),
    raw: {},
  })),
  name: makeCopyName(source.name),
  root: {},
});

export const taskContentToTemplateDraft = (
  content: TaskContentDraft,
  storeIds: string[],
): TaskTemplateDraft => ({
  allowOverdue: content.allowOverdue,
  category: content.category || 'temporary',
  description: content.description,
  dueTime: '',
  groups: content.groups.map((group) => ({
    description: group.description,
    id: group.id,
    items: group.items.map((item) => ({
      fieldType: item.fieldType,
      guidance: item.guidance,
      id: item.id,
      imageRequirement: item.imageRequirement,
      isRequired: item.isRequired,
      label: item.label,
      minimumImageCount: item.minimumImageCount,
      optionsText: item.optionsText,
      referenceImagePath: item.referenceImagePaths[0] ?? null,
      referenceImagePaths: [...item.referenceImagePaths],
      referenceImageUrl: item.referenceImageUrls[0] ?? null,
      referenceImageUrls: [...item.referenceImageUrls],
    })),
    title: group.title,
  })),
  id: null,
  name: content.name,
  recurrence: 'none',
  recurrenceDay: null,
  requiresReview: content.requiresReview,
  storeIds: [...storeIds],
});

export const templateDraftToPreviewGroups = (draft: TaskTemplateDraft): TaskPreviewGroup[] => draft.groups.map((group) => ({
  description: group.description,
  id: group.id,
  items: group.items.map((item) => ({
    fieldType: item.fieldType,
    guidance: item.guidance,
    id: item.id,
    imageRequirement: item.imageRequirement,
    isRequired: item.isRequired,
    label: item.label,
    minimumImageCount: item.minimumImageCount,
    options: item.optionsText.split('\n').map((entry) => entry.trim()).filter(Boolean),
    referenceImagePaths: item.referenceImagePaths,
    referenceImageUrls: item.referenceImageUrls,
  })),
  title: group.title,
}));

export const taskContentToPreviewGroups = (draft: TaskContentDraft): TaskPreviewGroup[] => draft.groups.map((group) => ({
  description: group.description,
  id: group.id,
  items: group.items.map((item) => ({
    fieldType: item.fieldType,
    guidance: item.guidance,
    id: item.id,
    imageRequirement: item.imageRequirement,
    isRequired: item.isRequired,
    label: item.label,
    minimumImageCount: item.minimumImageCount,
    options: item.optionsText.split('\n').map((entry) => entry.trim()).filter(Boolean),
    referenceImagePaths: item.referenceImagePaths,
    referenceImageUrls: item.referenceImageUrls,
  })),
  title: group.title,
}));

export const saveTaskDuplicateDraft = (draft: TaskDuplicatePublishDraft) => {
  try {
    const serializable: TaskDuplicatePublishDraft = {
      ...draft,
      content: {
        ...draft.content,
        groups: draft.content.groups.map((group) => ({
          ...group,
          items: group.items.map((item) => ({
            ...item,
            // Drop transient blob:/data: URLs before serializing to sessionStorage.
            referenceImageUrls: item.referenceImageUrls.filter((url) => url && !url.startsWith('blob:') && !url.startsWith('data:')),
          })),
        })),
      },
    };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota issues.
  }
};

export const readTaskDuplicateDraft = (): TaskDuplicatePublishDraft | null => {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TaskDuplicatePublishDraft;
    if (!parsed || !parsed.content || !Array.isArray(parsed.content.groups)) return null;
    return parsed;
  } catch {
    return null;
  }
};

export const clearTaskDuplicateDraft = () => {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
};
