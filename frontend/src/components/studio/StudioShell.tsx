import React, { useState, useRef, useCallback, useEffect } from 'react';
import { MessageSquareText, FolderTree, FileCode2, Boxes } from 'lucide-react';
import { InspectorMode } from '../../types';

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

  // Automatically bring Inspector to focus on mobile when opened explicitly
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

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      isDraggingRef.current = true;
      setIsDragging(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!isDraggingRef.current) return;
        updateWidthFromClientX(moveEvent.clientX);
      };

      const handleMouseUp = () => {
        isDraggingRef.current = false;
        setIsDragging(false);
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [updateWidthFromClientX]
  );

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
      className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-[#070a12]"
    >
      {/* Mobile View Switcher (< 768px) */}
      <div className="md:hidden flex bg-[#090d16] border-b border-slate-800/80 text-xs shrink-0 select-none">
        <button
          type="button"
          onClick={() => setMobileTab('research')}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center space-x-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'research'
              ? 'border-sky-400 text-slate-100 bg-[#070a12]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <MessageSquareText className="w-3.5 h-3.5" />
          <span>Research</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab('files');
            if (!isFilesOpen) onToggleFiles();
          }}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center space-x-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'files'
              ? 'border-sky-400 text-slate-100 bg-[#070a12]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FolderTree className="w-3.5 h-3.5" />
          <span>Files</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab('inspector');
            if (!isInspectorOpen) onSelectInspectorMode('source');
          }}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center space-x-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'inspector'
              ? 'border-sky-400 text-slate-100 bg-[#070a12]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          {inspectorMode === 'strata' ? (
            <Boxes className="w-3.5 h-3.5" />
          ) : (
            <FileCode2 className="w-3.5 h-3.5" />
          )}
          <span>{inspectorMode === 'strata' ? '3D Atlas' : 'Source'}</span>
        </button>
      </div>

      {/* Main Workspace Container */}
      <div ref={workspaceRef} className="flex-1 min-h-0 w-full flex overflow-hidden relative">
        {/* Left Sources Rail (inline on desktop lg+ when open, overlay drawer below lg) */}
        {isFilesOpen && (
          <>
            {isDesktop && (
              <div
                onClick={onCloseFiles}
                className="lg:hidden fixed inset-0 bg-black/50 z-20"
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
                  : 'flex w-64 shrink-0 h-full lg:static absolute inset-y-0 left-0 z-30 shadow-2xl lg:shadow-none'
              }`}
            >
              {filesRail}
            </div>
          </>
        )}

        {/* Center Research Canvas */}
        <main
          data-testid="research-canvas"
          className={`flex-1 min-w-0 h-full flex-col bg-[#070a12] overflow-hidden ${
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
            onMouseDown={handleMouseDown}
            className="w-1.5 bg-slate-900 hover:bg-sky-500/80 focus:bg-sky-500 focus:outline-none border-l border-slate-800/90 transition-colors cursor-col-resize hidden md:flex items-center justify-center group select-none touch-none shrink-0 z-10"
            title="Drag to resize Evidence Inspector"
            aria-label="Resize Evidence Inspector"
          >
            <div className="w-0.5 h-8 bg-slate-700 group-hover:bg-sky-200 rounded-full transition-colors" />
          </div>
        )}

        {/* Right Evidence Inspector (Closed at startup; opens smoothly on demand or Full-Canvas) */}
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
            className={`h-full flex-col bg-[#090d16] overflow-hidden shrink-0 ${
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
