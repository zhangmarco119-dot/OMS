import { Camera, CheckSquare, FileText, Layers, ListChecks } from 'lucide-react';
import { useMemo } from 'react';

import {
  fieldTypeLabel,
  type ImageRequirement,
  type TaskTemplateFieldType,
} from '../task-templates/templateForm';
import { formatImageRequirementLabel } from './taskPresentation';
import { TaskReferenceImagePreview } from './TaskReferenceImagePreview';

export interface TaskPreviewItem {
  fieldType: TaskTemplateFieldType;
  guidance: string;
  id: string;
  imageRequirement: ImageRequirement;
  isRequired: boolean;
  label: string;
  minimumImageCount: number;
  options: string[];
  referenceImagePaths: string[];
  referenceImageUrls: string[];
}

export interface TaskPreviewGroup {
  description: string;
  id: string;
  items: TaskPreviewItem[];
  title: string;
}

export function TaskStructurePreview({
  description,
  emptyLabel = '此任务暂无检查项目。',
  groups,
  referenceImagesLoading = false,
}: {
  description?: string;
  emptyLabel?: string;
  groups: TaskPreviewGroup[];
  referenceImagesLoading?: boolean;
}) {
  const stats = useMemo(() => {
    let totalItems = 0;
    let requiredItems = 0;
    let photoItems = 0;
    groups.forEach((group) => {
      group.items.forEach((item) => {
        totalItems += 1;
        if (item.isRequired) requiredItems += 1;
        if (formatImageRequirementLabel(item.fieldType, item.imageRequirement, item.minimumImageCount)) {
          photoItems += 1;
        }
      });
    });
    return { groupCount: groups.length, photoItems, requiredItems, totalItems };
  }, [groups]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-2">
        <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 text-center">
          <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
            <Layers className="h-3.5 w-3.5 text-brand-600" />
            分组
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">{stats.groupCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 text-center">
          <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
            <ListChecks className="h-3.5 w-3.5 text-brand-600" />
            检查项
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">{stats.totalItems}</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 text-center">
          <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
            <CheckSquare className="h-3.5 w-3.5 text-emerald-600" />
            必填
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">{stats.requiredItems}</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-2.5 py-2 text-center">
          <p className="flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-500">
            <Camera className="h-3.5 w-3.5 text-amber-600" />
            需拍照
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">{stats.photoItems}</p>
        </div>
      </div>

      {description?.trim() ? (
        <section className="rounded-xl border border-brand-100 bg-brand-50/60 p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-bold text-brand-800">
            <FileText className="h-3.5 w-3.5" />
            任务说明
          </p>
          <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
            {description.trim()}
          </p>
        </section>
      ) : null}

      {groups.length === 0 ? (
        <p className="ui-card p-5 text-center text-sm text-slate-500">{emptyLabel}</p>
      ) : (
        <div className="space-y-3.5">
          {groups.map((group, groupIndex) => (
            <section className="space-y-2.5" key={group.id}>
              <div className="flex items-start justify-between gap-2 px-1">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 shrink-0 rounded-md bg-brand-600 px-2 py-0.5 text-xs font-bold text-white">
                    分组 {groupIndex + 1}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900">{group.title || `分组 ${groupIndex + 1}`}</h3>
                    {group.description.trim() ? (
                      <p className="mt-0.5 whitespace-pre-wrap text-xs leading-5 text-slate-500">
                        {group.description.trim()}
                      </p>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                  {group.items.length} 项
                </span>
              </div>

              <div className="space-y-2.5">
                {group.items.map((item, itemIndex) => {
                  const photoLabel = formatImageRequirementLabel(
                    item.fieldType,
                    item.imageRequirement,
                    item.minimumImageCount,
                  );
                  const loadingRefs = referenceImagesLoading
                    || item.referenceImagePaths.length > item.referenceImageUrls.length;
                  return (
                    <article className="ui-card p-3.5 sm:p-4" key={item.id}>
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 px-1.5 text-xs font-bold tabular-nums text-slate-700">
                          {groupIndex + 1}.{itemIndex + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="font-bold text-slate-900">
                              {item.label}
                              {item.isRequired ? <span className="ml-1 text-red-600">*</span> : null}
                            </h4>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                              {fieldTypeLabel[item.fieldType] ?? item.fieldType}
                            </span>
                            {!item.isRequired ? (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                                选填
                              </span>
                            ) : null}
                            {photoLabel ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                <Camera className="h-3 w-3" />
                                {photoLabel}
                              </span>
                            ) : null}
                          </div>

                          {item.guidance.trim() ? (
                            <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">
                              <span className="font-semibold text-slate-500">标准说明：</span>
                              <span className="whitespace-pre-wrap break-words">{item.guidance.trim()}</span>
                            </div>
                          ) : null}

                          {['single_choice', 'multi_choice'].includes(item.fieldType) && item.options.length > 0 ? (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-500">可选项：</span>
                              {item.options.map((option) => (
                                <span
                                  className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700"
                                  key={option}
                                >
                                  {option}
                                </span>
                              ))}
                            </div>
                          ) : null}

                          <TaskReferenceImagePreview
                            loading={loadingRefs}
                            urls={item.referenceImageUrls.filter(Boolean)}
                          />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
