import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../../packages/design-system/react/RemixIcons';
import {
  designRoutes, designScenarios, findDesignScenario,
  type DesignEditorApp, type DesignProject, type DesignScenarioId,
} from '../../../shared/design-project';
import { IconButton } from 'open-design-ui/icon-button';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import {
  computeGridColumns,
  DEFAULT_VIRTUALIZE_THRESHOLD,
  useVirtualContainerMetrics,
  useVirtualRows,
} from '../hooks/useVirtualGridRows';
import { designClient } from './designClient';
import { ScaledPreviewThumb } from './ScaledPreviewThumb';
import './design.css';

const DESIGN_GRID_MIN_COL = 276;
const DESIGN_GRID_GAP = 16;

type RenamingState = { id: string; draft: string; original: string } | null;

/**
 * Memoized grid subtree paired with `useDeferredValue` in `DesignProjectList` so urgent
 * keystrokes update the search input without re-running virtual row layout or card diffs.
 */
const DesignProjectGrid = memo(function DesignProjectGrid({
  filtered,
  compact,
  loading,
  trashed,
  renaming,
  openActionsId,
  actionsHandle,
  onOpen,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onRestore,
  onDelete,
}: {
  filtered: DesignProject[];
  compact: boolean;
  loading: boolean;
  trashed: boolean;
  renaming: RenamingState;
  openActionsId: string | null;
  actionsHandle: ReturnType<typeof Popover.createHandle<DesignProject>>;
  onOpen: (projectId: string) => void;
  onRenameDraftChange: (draft: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onRestore: (project: DesignProject) => void;
  onDelete: (project: DesignProject) => void;
}) {
  const { t } = useI18n();
  const shouldVirtualize = !compact && !loading && filtered.length > DEFAULT_VIRTUALIZE_THRESHOLD;
  const virtualMetrics = useVirtualContainerMetrics(shouldVirtualize);
  const columns = computeGridColumns(virtualMetrics.containerWidth, DESIGN_GRID_MIN_COL, DESIGN_GRID_GAP);
  const rowCount = Math.ceil(filtered.length / columns);

  const pinnedRowIndexes = useMemo(() => {
    const indexes: number[] = [];
    if (renaming?.id) {
      const idx = filtered.findIndex(p => p.id === renaming.id);
      if (idx >= 0) indexes.push(Math.floor(idx / columns));
    }
    if (openActionsId) {
      const idx = filtered.findIndex(p => p.id === openActionsId);
      if (idx >= 0) indexes.push(Math.floor(idx / columns));
    }
    return indexes;
  }, [filtered, renaming?.id, openActionsId, columns]);

  const estimateRowHeight = useCallback(() => {
    const width = virtualMetrics.containerWidth > 0 ? virtualMetrics.containerWidth : DESIGN_GRID_MIN_COL;
    const cardWidth = Math.max(DESIGN_GRID_MIN_COL, (width - (columns - 1) * DESIGN_GRID_GAP) / columns);
    return Math.round(cardWidth * (10 / 16) + 112);
  }, [virtualMetrics.containerWidth, columns]);

  const getRowKey = useCallback(
    (rowIndex: number) => filtered[rowIndex * columns]?.id ?? rowIndex,
    [filtered, columns],
  );

  const virtualRows = useVirtualRows({
    metrics: virtualMetrics,
    rowCount,
    estimateRowHeight,
    getRowKey,
    gap: DESIGN_GRID_GAP,
    overscan: 3,
    pinnedRowIndexes,
    measureKey: `${columns}|${trashed ? 1 : 0}`,
  });

  const renderProjectCard = (project: DesignProject) => {
    const scen = findDesignScenario(project.scenario);
    const isEditingTitle = renaming?.id === project.id;
    return (
      <article key={project.id} className="om-design-card">
        <ScaledPreviewThumb
          src={designRoutes.raw(project.id, project.entry)}
          title={project.title}
          badge={scen ? t(scen.label) : project.scenario}
        />
        <div className="om-design-card-body">
          {isEditingTitle ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                className="om-design-input"
                style={{ flex: 1, minWidth: 0 }}
                autoFocus
                value={renaming.draft}
                onChange={e => onRenameDraftChange(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') onCommitRename();
                  if (e.key === 'Escape') onCancelRename();
                }}
              />
              <Button type="button" size="sm" variant="primary" onClick={onCommitRename}>{t('Save')}</Button>
            </div>
          ) : (
            <strong className="om-design-card-title">{project.title}</strong>
          )}
          <span className="om-design-muted">{project.versionLabel ?? 'v1'} · {new Date(project.updatedAt).toLocaleDateString()}</span>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 'auto' }}>
            {trashed ? (
              <>
                <Button type="button" size="sm" variant="secondary" onClick={() => onRestore(project)}>{t('Restore')}</Button>
                <Button type="button" size="sm" variant="danger" onClick={() => onDelete(project)}>{t('Delete')}</Button>
              </>
            ) : (
              <>
                <Button type="button" size="sm" variant="primary" onClick={() => onOpen(project.id)}>{t('Open')}</Button>
                <Popover.Trigger
                  handle={actionsHandle}
                  payload={project}
                  render={
                    <IconButton
                      aria-label={t('Project actions')}
                      data-project-id={project.id}
                      icon={<RemixIcon name="more-line" size={16} />}
                    />
                  }
                />
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  if (loading) {
    return <div className="om-design-muted">{t('Loading design projects…')}</div>;
  }
  if (filtered.length === 0) {
    return (
      <div className="om-design-item-card" style={{ padding: 28, alignItems: 'center', textAlign: 'center' }}>
        <p className="om-design-muted" style={{ margin: 0 }}>
          {trashed ? t('Trash is empty.') : t('No design projects yet. Create one, import an Open Design ZIP, or send a brief to your MCP Agent.')}
        </p>
      </div>
    );
  }
  if (virtualRows.virtualized) {
    return (
      <div
        ref={virtualMetrics.containerRef}
        className="om-design-grid-virtual"
        style={{ height: virtualRows.totalSize }}
      >
        {virtualRows.virtualItems.map(virtualRow => {
          const startIdx = virtualRow.index * columns;
          const rowProjects = filtered.slice(startIdx, startIdx + columns);
          return (
            <div
              key={virtualRow.key}
              ref={virtualRows.measureElement}
              data-index={virtualRow.index}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                display: 'grid',
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                columnGap: DESIGN_GRID_GAP,
                transform: `translateY(${virtualRow.start - virtualRows.scrollMargin}px)`,
              }}
            >
              {rowProjects.map(renderProjectCard)}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div ref={virtualMetrics.containerRef} className="om-design-grid">
      {!virtualRows.pending && filtered.map(renderProjectCard)}
    </div>
  );
});

export function DesignProjectList({
  scenario,
  compact = false,
  onOpen,
  onCreate,
}: {
  scenario?: DesignScenarioId;
  compact?: boolean;
  onOpen: (projectId: string) => void;
  onCreate?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const showToast = toast.showToast;
  const [projects, setProjects] = useState<DesignProject[]>([]);
  const [editors, setEditors] = useState<DesignEditorApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filterScenario, setFilterScenario] = useState<string>(scenario ?? 'all');
  const [trashed, setTrashed] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; original: string; draft: string } | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const actionsHandle = useMemo(() => Popover.createHandle<DesignProject>(), []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await designClient.listProjects({ scenario, trashed });
      if (Array.isArray(res?.projects)) setProjects(res.projects);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not load design projects'), 'error', 'feedback');
    } finally {
      setLoading(false);
    }
  }, [scenario, trashed, showToast, t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    designClient.detectEditors().then(res => { if (Array.isArray(res?.editors)) setEditors(res.editors.filter(e => e.available)); }).catch(() => {});
  }, []);

  const handleCreate = async (scen: DesignScenarioId) => {
    setNewMenuOpen(false);
    try {
      const { project } = await designClient.createProject({ scenario: scen });
      if (onCreate) onCreate(project.id); else onOpen(project.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not create project'), 'error', 'feedback');
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await designClient.importZipFile(file);
      showToast(t('Imported {count} design project(s)', { count: res.projects.length }), 'info', 'feedback');
      await load();
      if (res.projects[0]) onOpen(res.projects[0].id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not import ZIP'), 'error', 'feedback');
    } finally {
      setImporting(false);
    }
  };

  const commitRename = useCallback(async () => {
    if (!renaming) return;
    const next = renaming.draft.trim();
    const target = renaming;
    setRenaming(null);
    if (!next || next === target.original) return;
    try {
      await designClient.renameProject(target.id, next, target.original);
      showToast(t('Project renamed'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not rename project'), 'error', 'feedback');
    }
  }, [renaming, showToast, t, load]);

  const handleRenameDraftChange = useCallback((draft: string) => {
    setRenaming(current => (current ? { ...current, draft } : current));
  }, []);

  const handleCancelRename = useCallback(() => {
    setRenaming(null);
  }, []);

  const handleCommitRename = useCallback(() => {
    void commitRename();
  }, [commitRename]);

  const handleDuplicate = async (project: DesignProject) => {
    try {
      await designClient.duplicateProject(project.id);
      showToast(t('Project duplicated'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not duplicate project'), 'error', 'feedback');
    }
  };

  const handleTrash = async (project: DesignProject) => {
    try {
      await designClient.trashProject(project.id);
      showToast(t('Moved to Trash'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not trash project'), 'error', 'feedback');
    }
  };

  const handleRestore = useCallback((project: DesignProject) => {
    void (async () => {
      try {
        await designClient.restoreProject(project.id);
        showToast(t('Project restored'), 'info', 'feedback');
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : t('Could not restore project'), 'error', 'feedback');
      }
    })();
  }, [showToast, t, load]);

  const handleDelete = useCallback((project: DesignProject) => {
    void (async () => {
      try {
        await designClient.deleteProject(project.id);
        showToast(t('Project permanently deleted'), 'info', 'feedback');
        await load();
      } catch (err) {
        showToast(err instanceof Error ? err.message : t('Could not delete project'), 'error', 'feedback');
      }
    })();
  }, [showToast, t, load]);

  const handleExport = async (project: DesignProject, format: 'zip' | 'open-design') => {
    try {
      const filename = await designClient.downloadExport(project.id, { format });
      showToast(t('Exported {filename}', { filename }), 'info', 'feedback');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Export failed'), 'error', 'feedback');
    }
  };

  const handleOpenIn = async (project: DesignProject, editor: DesignEditorApp) => {
    try {
      await designClient.openIn(project.id, editor.id);
      showToast(t('Opened in {app}', { app: editor.label }), 'info', 'feedback');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not open editor'), 'error', 'feedback');
    }
  };

  const deferredQuery = useDeferredValue(query);
  const deferredScenario = useDeferredValue(filterScenario);

  const filtered = useMemo(() => {
    const byScenario = projects.filter(p => scenario || deferredScenario === 'all' || p.scenario === deferredScenario);
    const ranked = deferredQuery.trim()
      ? rankSearchResults(byScenario, deferredQuery, p => {
          const scenarioDef = findDesignScenario(p.scenario);
          return {
            id: p.id,
            title: p.title,
            subtitle: scenarioDef ? t(scenarioDef.label) : p.scenario,
            aliases: [p.scenario, scenarioDef?.label ?? ''],
          };
        }).map(r => r.item)
      : byScenario;
    return ranked.slice(0, compact ? 6 : 200);
  }, [projects, deferredQuery, deferredScenario, scenario, compact, t]);

  useEffect(() => {
    if (trashed && openActionsId) {
      actionsHandle.close();
      setOpenActionsId(null);
    }
  }, [trashed, openActionsId, actionsHandle]);

  useEffect(() => {
    if (openActionsId && !filtered.some(p => p.id === openActionsId)) {
      actionsHandle.close();
      setOpenActionsId(null);
    }
  }, [filtered, openActionsId, actionsHandle]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!compact && (
        <div className="om-design-section-head">
          <div className="om-design-header-group">
            <input
              type="search"
              className="om-design-input"
              placeholder={t('Search design projects…')}
              aria-label={t('Search design projects…')}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {!scenario && (
              <div className="om-design-segmented">
                <Button type="button" size="sm" variant={filterScenario === 'all' ? 'secondary' : 'ghost'} onClick={() => setFilterScenario('all')}>{t('All')}</Button>
                {designScenarios.map(s => (
                  <Button key={s.id} type="button" size="sm" variant={filterScenario === s.id ? 'secondary' : 'ghost'} onClick={() => setFilterScenario(s.id)}>
                    {t(s.label)}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="om-design-header-group">
            <Button type="button" size="sm" variant={trashed ? 'secondary' : 'ghost'} icon={<RemixIcon name="delete-bin-line" size={14} />} onClick={() => setTrashed(v => !v)}>
              {trashed ? t('Viewing Trash') : t('Trash')}
            </Button>
            <input ref={fileInputRef} type="file" accept=".zip" style={{ display: 'none' }} onChange={handleImportFile} />
            <Button type="button" size="sm" variant="secondary" loading={importing} icon={<RemixIcon name="upload-2-line" size={14} />} onClick={() => fileInputRef.current?.click()}>
              {t('Import ZIP')}
            </Button>
            <Popover.Root modal={false} open={newMenuOpen} onOpenChange={setNewMenuOpen}>
              <Popover.Trigger render={
                <Button type="button" size="sm" variant="primary" icon={<RemixIcon name="add-line" size={14} />}>
                  {t('New project')}
                </Button>
              } />
              <Popover.Portal>
                <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
                  <Popover.Popup className="om-design-popover">
                    {designScenarios.map(s => (
                      <Button key={s.id} type="button" size="sm" variant="ghost" icon={<RemixIcon name={s.icon} size={14} />} style={{ justifyContent: 'flex-start' }} onClick={() => void handleCreate(s.id)}>
                        {t(s.label)}
                      </Button>
                    ))}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      )}

      <DesignProjectGrid
        filtered={filtered}
        compact={compact}
        loading={loading}
        trashed={trashed}
        renaming={renaming}
        openActionsId={openActionsId}
        actionsHandle={actionsHandle}
        onOpen={onOpen}
        onRenameDraftChange={handleRenameDraftChange}
        onCommitRename={handleCommitRename}
        onCancelRename={handleCancelRename}
        onRestore={handleRestore}
        onDelete={handleDelete}
      />
      <Popover.Root
        handle={actionsHandle}
        modal={false}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            setOpenActionsId(null);
            return;
          }
          setOpenActionsId(details.trigger?.getAttribute('data-project-id') ?? null);
        }}
      >
        {({ payload: project }) => (
          <Popover.Portal>
            <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
              <Popover.Popup className="om-design-popover" style={{ minWidth: 210 }}>
                {!trashed && project && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RemixIcon name="edit-line" size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        setRenaming({ id: project.id, original: project.title, draft: project.title });
                      }}
                    >
                      {t('Rename')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RemixIcon name="file-copy-line" size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleDuplicate(project);
                      }}
                    >
                      {t('Duplicate')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RemixIcon name="download-2-line" size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleExport(project, 'open-design');
                      }}
                    >
                      {t('Export for Open Design')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RemixIcon name="download-2-line" size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleExport(project, 'zip');
                      }}
                    >
                      {t('Export ZIP')}
                    </Button>
                    {editors.slice(0, 3).map(ed => (
                      <Button
                        key={ed.id}
                        type="button"
                        size="sm"
                        variant="ghost"
                        style={{ justifyContent: 'flex-start' }}
                        icon={<RemixIcon name={ed.icon} size={14} />}
                        onClick={() => {
                          actionsHandle.close();
                          void handleOpenIn(project, ed);
                        }}
                      >
                        {t('Open in')} {ed.label}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RemixIcon name="delete-bin-line" size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleTrash(project);
                      }}
                    >
                      {t('Move to Trash')}
                    </Button>
                  </>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
      <StudioToastViewport {...toast} />
    </div>
  );
}
