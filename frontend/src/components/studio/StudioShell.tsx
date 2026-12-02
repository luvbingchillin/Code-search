import React, { useState, useRef, useCallback, useEffect } from 'react';
import { ChatCircleText, FileCode, FolderSimple } from '@phosphor-icons/react';
import { InspectorMode } from '../../types';
import { StrataIcon } from '../icons/StudioIcons';

export interface StudioShellProps {
  isFilesOpen: boolean;
  onCloseFiles: () => void;
  inspectorMode: InspectorMode;
  isInspectorExpanded: boolean;
  onSelectInspectorMode: (mode: Exclude<InspectorMode, 'closed'>) => void;
  onToggleFiles: () => void;
  filesRail: React.ReactNode;
  researchCanvas: React.ReactNode;
  evidenceInspector: React.ReactNode;
}

export const StudioShell: React.FC<StudioShellProps> = ({
  isFilesOpen,
  onCloseFiles,
  inspectorMode,
  isInspectorExpanded,
  onSelectInspectorMode,
  onToggleFiles,
  filesRail,
  researchCanvas,
  evidenceInspector,
}) => {
  const [rightWidthPercent, setRightWidthPercent] = useState<number>(48);
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 768;
    }
    return true;
  });
  const [mobileTab, setMobileTab] = useState<'research' | 'files' | 'inspector'>('research');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const isInspectorOpen = inspectorMode !== 'closed';

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth >= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!isDesktop && isInspectorOpen) {
      setMobileTab('inspector');
    } else if (!isDesktop && !isInspectorOpen && mobileTab === 'inspector') {
      setMobileTab('research');
    }
  }, [isDesktop, isInspectorOpen, mobileTab]);

  const updateWidthFromClientX = useCallback((clientX: number) => {
    if (!workspaceRef.current) return;
    const rect = workspaceRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawRightPct = ((rect.right - clientX) / rect.width) * 100;
    const minPct = rect.width >= 780 ? Math.max(32, (360 / rect.width) * 100) : 35;
    const maxPct = Math.min(64, 100 - minPct);
    const clamped = Math.max(minPct, Math.min(maxPct, rawRightPct));
    setRightWidthPercent(clamped);
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    isDraggingRef.current = true;
    setIsDragging(true);
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic environments
      }
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      updateWidthFromClientX(e.clientX);
    },
    [updateWidthFromClientX]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = false;
    setIsDragging(false);
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setRightWidthPercent((prev) => Math.min(64, prev + 4));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setRightWidthPercent((prev) => Math.max(32, prev - 4));
    }
  };

  const showCenterDesktop = !(isInspectorOpen && isInspectorExpanded);

  return (
    <div
      data-testid="studio-shell"
      className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-canvas"
    >
      {/* Mobile View Switcher (< 768px) */}
      <div className="md:hidden flex bg-chrome border-b border-subtle text-xs shrink-0 select-none">
        <button
          type="button"
          onClick={() => setMobileTab('research')}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center gap-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'research'
              ? 'border-accent text-ink bg-canvas'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          <ChatCircleText size={15} weight={mobileTab === 'research' ? 'duotone' : 'regular'} />
          <span>Research</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab('files');
            if (!isFilesOpen) onToggleFiles();
          }}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center gap-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'files'
              ? 'border-accent text-ink bg-canvas'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          <FolderSimple size={15} weight={mobileTab === 'files' ? 'duotone' : 'regular'} />
          <span>Files</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab('inspector');
            if (!isInspectorOpen) onSelectInspectorMode('source');
          }}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center gap-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'inspector'
              ? 'border-accent text-ink bg-canvas'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          {inspectorMode === 'strata' ? (
            <StrataIcon size={15} active={mobileTab === 'inspector'} />
          ) : (
            <FileCode size={15} weight={mobileTab === 'inspector' ? 'duotone' : 'regular'} />
          )}
          <span>{inspectorMode === 'strata' ? '3D Strata' : 'Inspector'}</span>
        </button>
      </div>

      {/* Main Workspace Container */}
      <div ref={workspaceRef} className="flex-1 min-h-0 w-full flex overflow-hidden relative">
        {/* Left Files Rail */}
        {isFilesOpen && (
          <>
            {isDesktop && (
              <div
                onClick={onCloseFiles}
                className="lg:hidden fixed inset-0 bg-backdrop z-20"
                aria-hidden="true"
              />
            )}
            <div
              data-testid="files-rail-container"
              className={`${
                !isDesktop
                  ? mobileTab === 'files'
                    ? 'flex w-full h-full'
                    : 'hidden'
                  : isInspectorExpanded && isInspectorOpen
                  ? 'hidden'
                  : 'flex w-64 shrink-0 h-full lg:static absolute inset-y-0 left-0 z-30 studio-shadow-elevated lg:shadow-none'
              }`}
            >
              {filesRail}
            </div>
          </>
        )}

        {/* Center Research Canvas */}
        <main
          data-testid="research-canvas"
          className={`flex-1 min-w-0 h-full flex-col bg-canvas overflow-hidden ${
            isDragging ? '' : 'transition-[width] duration-150 ease-out'
          } ${
            (!isDesktop && mobileTab !== 'research') || (isDesktop && !showCenterDesktop)
              ? 'hidden'
              : 'flex'
          }`}
        >
          {researchCanvas}
        </main>

        {/* Resizable Divider */}
        {isDesktop && isInspectorOpen && !isInspectorExpanded && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={Math.round(rightWidthPercent)}
            aria-valuemin={32}
            aria-valuemax={64}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="w-1.5 bg-chrome hover:bg-accent-solid focus:bg-accent-solid focus:outline-none border-l border-subtle transition-colors cursor-col-resize hidden md:flex items-center justify-center group select-none touch-none shrink-0 z-10"
            title="Drag to resize Evidence Inspector"
            aria-label="Resize Evidence Inspector"
          >
            <div className="w-0.5 h-8 bg-strong group-hover:bg-on-solid rounded-full transition-colors" />
          </div>
        )}

        {/* Right Evidence Inspector */}
        {isInspectorOpen && (
          <section
            data-testid="evidence-inspector-pane"
            aria-label="Evidence Inspector"
            style={{
              width: !isDesktop
                ? '100%'
                : isInspectorExpanded
                ? '100%'
                : `${rightWidthPercent}%`,
            }}
            className={`h-full flex-col bg-chrome overflow-hidden shrink-0 ${
              isDragging ? '' : 'transition-[width] duration-150 ease-out'
            } ${!isDesktop && mobileTab !== 'inspector' ? 'hidden' : 'flex'}`}
          >
            {evidenceInspector}
          </section>
        )}
      </div>
    </div>
  );
};
