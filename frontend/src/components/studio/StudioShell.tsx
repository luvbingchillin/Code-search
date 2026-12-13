import React, { useState, useRef, useCallback, useEffect } from 'react';
import { ChatCircleText, FileCode, FolderSimple } from '@phosphor-icons/react';
import { InspectorMode } from '../../types';
import { StrataIcon } from '../icons/StudioIcons';

export interface StudioShellProps {
  inspectorMode: InspectorMode;
  isInspectorExpanded: boolean;
  codeFocusNonce?: number;
  onOpenCodePanel?: () => void;
  onSelectInspectorMode?: (mode: Exclude<InspectorMode, 'closed'>) => void;
  researchCanvas: React.ReactNode;
  evidenceInspector: React.ReactNode;
}

export const StudioShell: React.FC<StudioShellProps> = ({
  inspectorMode,
  isInspectorExpanded,
  codeFocusNonce = 0,
  onOpenCodePanel,
  onSelectInspectorMode,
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
  const [mobileTab, setMobileTab] = useState<'chat' | 'code'>('chat');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const isCodePanelOpen = inspectorMode !== 'closed';
  const prevIsCodePanelOpenRef = useRef<boolean>(isCodePanelOpen);
  const prevCodeFocusNonceRef = useRef<number>(codeFocusNonce);

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth >= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const wasOpen = prevIsCodePanelOpenRef.current;
    prevIsCodePanelOpenRef.current = isCodePanelOpen;

    if (!isDesktop) {
      if (!wasOpen && isCodePanelOpen) {
        // Auto-switch to Code tab when transitioning closed -> open
        setMobileTab('code');
      } else if (!isCodePanelOpen) {
        setMobileTab((prev) => (prev === 'code' ? 'chat' : prev));
      }
    }
  }, [isDesktop, isCodePanelOpen]);

  useEffect(() => {
    const prevNonce = prevCodeFocusNonceRef.current;
    prevCodeFocusNonceRef.current = codeFocusNonce;
    if (!isDesktop && codeFocusNonce > prevNonce && isCodePanelOpen) {
      setMobileTab('code');
    }
  }, [isDesktop, codeFocusNonce, isCodePanelOpen]);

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

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setRightWidthPercent((prev) => Math.min(64, prev + 4));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setRightWidthPercent((prev) => Math.max(32, prev - 4));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setRightWidthPercent(48);
    }
  }, []);

  const showCenterDesktop = !(isCodePanelOpen && isInspectorExpanded);

  return (
    <div
      data-testid="studio-shell"
      className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-canvas"
    >
      {/* Narrow-Viewport View Switcher (< 768px): Chat | Code */}
      <div
        role="tablist"
        aria-label="Workspace view"
        className="md:hidden flex bg-chrome border-b border-subtle text-xs shrink-0 select-none"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chat'}
          data-testid="mobile-tab-chat"
          onClick={() => setMobileTab('chat')}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center gap-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'chat'
              ? 'border-accent text-ink bg-canvas'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          <ChatCircleText size={15} weight={mobileTab === 'chat' ? 'duotone' : 'regular'} />
          <span>Chat</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'code'}
          data-testid="mobile-tab-code"
          onClick={() => {
            setMobileTab('code');
            if (!isCodePanelOpen) {
              if (onOpenCodePanel) {
                onOpenCodePanel();
              } else {
                onSelectInspectorMode?.('files');
              }
            }
          }}
          className={`flex-1 min-h-[40px] py-2 flex items-center justify-center gap-1.5 border-b-2 font-medium transition-colors ${
            mobileTab === 'code'
              ? 'border-accent text-ink bg-canvas'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          {inspectorMode === 'strata' ? (
            <StrataIcon size={15} active={mobileTab === 'code'} />
          ) : inspectorMode === 'files' ? (
            <FolderSimple size={15} weight={mobileTab === 'code' ? 'duotone' : 'regular'} />
          ) : (
            <FileCode size={15} weight={mobileTab === 'code' ? 'duotone' : 'regular'} />
          )}
          <span>Code</span>
        </button>
      </div>

      {/* Main 2-Pane Workspace Container (Chat + Unified Code Panel) */}
      <div ref={workspaceRef} className="flex-1 min-h-0 w-full flex overflow-hidden relative">
        {/* Left/Center Chat Canvas */}
        <main
          data-testid="research-canvas"
          className={`flex-1 min-w-0 h-full flex-col bg-canvas overflow-hidden ${
            (!isDesktop && mobileTab !== 'chat') || (isDesktop && !showCenterDesktop)
              ? 'hidden'
              : 'flex'
          }`}
        >
          {researchCanvas}
        </main>

        {/* Resizable Divider */}
        {isDesktop && isCodePanelOpen && !isInspectorExpanded && (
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
            title="Drag to resize Code panel"
            aria-label="Resize Code panel"
          >
            <div className="w-0.5 h-8 bg-strong group-hover:bg-on-solid rounded-full transition-colors" />
          </div>
        )}

        {/* Right Unified Code Panel (Files | Source | Code Map) */}
        {isCodePanelOpen && (
          <section
            data-testid="evidence-inspector-pane"
            aria-label="Code panel"
            style={{
              width: !isDesktop
                ? '100%'
                : isInspectorExpanded
                ? '100%'
                : `${rightWidthPercent}%`,
            }}
            className={`h-full flex-col bg-chrome overflow-hidden shrink-0 ${
              !isDesktop && mobileTab !== 'code' ? 'hidden' : 'flex'
            }`}
          >
            {evidenceInspector}
          </section>
        )}
      </div>
    </div>
  );
};
