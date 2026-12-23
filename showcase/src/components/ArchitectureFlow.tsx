import React, { useEffect, useRef, useState } from 'react';
import { AirplaneTilt, ShieldCheck, WifiHigh, WifiSlash } from './ShowcaseIcons';

export const ArchitectureFlow: React.FC = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const [wifiOff, setWifiOff] = useState(false);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [prefersReducedMotion] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && (entries[0]?.intersectionRatio ?? 0) >= 0.15) {
          setPulseSeq((prev) => (prev === 0 ? 1 : prev));
          observer.disconnect();
        }
      },
      { threshold: [0.15] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleToggleWifi = () => {
    setWifiOff((prev) => !prev);
    setPulseSeq((prev) => prev + 1);
  };

  return (
    <section
      id="pipeline"
      ref={sectionRef}
      className="py-16 md:py-24 relative chande-perforated scroll-mt-24"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
          <div className="max-w-2xl text-left">
            <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
              Turn Off Wi-Fi.{' '}
              <span className="highlight-sweep">It Still Works.</span>
            </h2>
            <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
              Once your embeddings and local model are cached, unplug the internet completely. Hybrid/regex search, WebGPU or Ollama AI, and 2D/3D mapping keep running locally — optional GitHub or API features only activate when you invoke them.
            </p>
          </div>

          {/* Chunky Tactile Wi-Fi Hardware Rocker */}
          <button
            type="button"
            role="switch"
            aria-checked={!wifiOff}
            data-testid="flow-wifi-toggle"
            onClick={handleToggleWifi}
            className={`inline-flex items-center gap-3 p-1.5 pr-4 rounded-2xl border-2 font-mono text-xs cursor-pointer transition-colors shrink-0 ${
              wifiOff
                ? 'bg-[#0a1f10] border-[#68f12b] text-[#68f12b]'
                : 'bg-white border-[#0a1f10] text-[#0a1f10] hover:bg-[#f4f3eb]'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center w-9 h-9 rounded-xl transition-colors ${
                wifiOff
                  ? 'bg-[#68f12b] text-[#0a1f10]'
                  : 'bg-[#0a1f10] text-[#68f12b]'
              }`}
            >
              {wifiOff ? (
                <AirplaneTilt size={18} weight="fill" />
              ) : (
                <WifiHigh size={18} weight="bold" />
              )}
            </span>
            <div className="flex flex-col text-left leading-tight">
              <span className="font-bold uppercase tracking-wider">
                {wifiOff ? 'Wi-Fi: OFF (Unplugged)' : 'Wi-Fi: ON (Shielded)'}
              </span>
              <span
                className={`text-[10px] ${
                  wifiOff ? 'text-[#dad0a7]' : 'text-[#243d2c]'
                }`}
              >
                {wifiOff ? 'Click to reconnect cord' : 'Click to pull the plug'}
              </span>
            </div>
          </button>
        </div>

        {/* Sculptural Faraday Laptop Cutaway Stage (isolated paint containment, reaches 0% CPU rest) */}
        <div
          className="editorial-plate-dark rounded-2xl overflow-hidden"
          style={{ contain: 'layout paint' }}
        >
          <div className="p-4 sm:p-7 bg-[#040e07]">
            {/* Crisp Stacked Mobile Layout (avoids 3px scaled SVG labels on narrow phones) */}
            <div className="md:hidden space-y-3 font-mono text-xs">
              <div className="rounded-xl bg-[#0a1f10] border-2 border-[#68f12b]/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#68f12b] font-bold">LOCAL MACHINE · SEALED</span>
                  <span className="text-[#dad0a7]">&lt; 150ms · LOCAL</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    { title: 'INDEX', sub: 'FTS5 + AST' },
                    { title: 'LOCAL AI', sub: 'GPU / Ollama' },
                    { title: '2D/3D MAP', sub: 'Call Trace' },
                  ].map((chip) => (
                    <div
                      key={chip.title}
                      className="rounded-lg bg-[#040e07] border border-[#68f12b]/70 p-2"
                    >
                      <div className="text-[10.5px] font-bold text-[#f4f3eb]">{chip.title}</div>
                      <div className="text-[9.5px] text-[#dad0a7] mt-0.5">{chip.sub}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div
                className={`rounded-xl border border-dashed p-3 flex items-center justify-between gap-2 ${
                  wifiOff
                    ? 'bg-[#07160c] border-[#68f12b]/50 text-[#68f12b]'
                    : 'bg-[#14090b] border-red-400/50 text-red-200'
                }`}
              >
                <span className="font-bold">EXTERNAL CLOUD</span>
                <span className="text-[11px]">
                  {wifiOff ? 'UNPLUGGED · 0B' : 'SHIELDED · 0B'}
                </span>
              </div>
            </div>

            <svg
              viewBox="0 0 920 330"
              className="hidden md:block w-full h-auto"
              role="img"
              aria-label="Laptop sealed inside an air-gapped Faraday ring while external cloud stays unplugged"
            >
              <defs>
                <radialGradient id="faradayGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#68f12b" stopOpacity="0.14" />
                  <stop offset="75%" stopColor="#143520" stopOpacity="0.06" />
                  <stop offset="100%" stopColor="#040e07" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Concentric Faraday Shield Halo Around Laptop */}
              <ellipse cx="326" cy="168" rx="292" ry="144" fill="url(#faradayGlow)" />
              <ellipse
                cx="326"
                cy="168"
                rx="286"
                ry="138"
                fill="none"
                stroke="#68f12b"
                strokeOpacity={wifiOff ? '0.9' : '0.62'}
                strokeWidth="2"
              />
              <ellipse
                cx="326"
                cy="168"
                rx="274"
                ry="127"
                fill="none"
                stroke="#68f12b"
                strokeOpacity="0.32"
                strokeDasharray="8 6"
                strokeWidth="1.2"
              />

              {/* Faraday Top Stamp */}
              <rect
                x="216"
                y="18"
                width="220"
                height="22"
                rx="11"
                fill="#0a1f10"
                stroke="#68f12b"
                strokeWidth="1.2"
              />
              <text
                x="326"
                y="33"
                textAnchor="middle"
                fill="#68f12b"
                fontSize="10"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {wifiOff ? 'AIRPLANE MODE · 100% OFFLINE' : 'FARADAY SHIELD · 0.00 KB OUT'}
              </text>

              {/* Sculpted Laptop Lid / Display Cutaway */}
              <rect
                x="112"
                y="62"
                width="428"
                height="174"
                rx="14"
                fill="#07160c"
                stroke="#dad0a7"
                strokeOpacity="0.65"
                strokeWidth="2"
              />
              <circle cx="326" cy="72" r="2.2" fill="#dad0a7" opacity="0.55" />

              {/* Inner Screen Glass */}
              <rect
                x="126"
                y="80"
                width="400"
                height="142"
                rx="8"
                fill="#040e07"
                stroke="#68f12b"
                strokeOpacity="0.35"
                strokeWidth="1"
              />

              {/* Live Query Header Inside Laptop Screen */}
              <rect x="138" y="92" width="376" height="26" rx="6" fill="#0a1f10" />
              <text
                x="150"
                y="109"
                fill="#68f12b"
                fontSize="11"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                &gt; &quot;How are redirects handled?&quot;
              </text>
              <text
                x="502"
                y="109"
                textAnchor="end"
                fill="#dad0a7"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                &lt; 150ms · LOCAL
              </text>

              {/* Harmonic Signal Wave & Bus */}
              <path
                d="M 162 166 C 205 136, 245 196, 290 166 C 335 136, 375 196, 420 166 C 450 146, 475 166, 492 166"
                fill="none"
                stroke="#68f12b"
                strokeOpacity="0.35"
                strokeWidth="2"
              />
              <path
                d="M 175 166 L 326 166 L 477 166"
                fill="none"
                stroke="#68f12b"
                strokeWidth="2.2"
                strokeDasharray="6 6"
              />
              {!prefersReducedMotion && pulseSeq > 0 && (
                <circle key={`bus-pulse-${pulseSeq}`} r="5" fill="#68f12b" opacity="0">
                  <animate
                    attributeName="opacity"
                    values="0;1;1;0"
                    keyTimes="0;0.1;0.85;1"
                    dur="1.1s"
                    repeatCount="2"
                    fill="freeze"
                  />
                  <animateMotion
                    dur="1.1s"
                    repeatCount="2"
                    fill="freeze"
                    path="M 175 166 L 326 166 L 477 166"
                  />
                </circle>
              )}

              {/* 3 Compact Internal Silicon Die Nodes */}
              {[
                { cx: 185, title: 'INDEX', sub: 'FTS5 + AST' },
                { cx: 326, title: 'LOCAL AI', sub: 'GPU / Ollama' },
                { cx: 467, title: '2D/3D MAP', sub: 'Call Trace' },
              ].map((chip) => (
                <g key={chip.title}>
                  <rect
                    x={chip.cx - 42}
                    y="142"
                    width="84"
                    height="48"
                    rx="9"
                    fill="#0a1f10"
                    stroke="#68f12b"
                    strokeWidth="1.5"
                  />
                  <text
                    x={chip.cx}
                    y="163"
                    textAnchor="middle"
                    fill="#f4f3eb"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {chip.title}
                  </text>
                  <text
                    x={chip.cx}
                    y="179"
                    textAnchor="middle"
                    fill="#68f12b"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {chip.sub}
                  </text>
                </g>
              ))}

              {/* Machined Laptop Base Deck */}
              <path
                d="M 84 238 L 568 238 L 552 258 L 100 258 Z"
                fill="#0a1f10"
                stroke="#dad0a7"
                strokeOpacity="0.65"
                strokeWidth="1.8"
              />
              <rect x="286" y="238" width="80" height="5" rx="2.5" fill="#dad0a7" opacity="0.5" />
              <circle cx="122" cy="248" r="3" fill="#68f12b" />
              <text
                x="133"
                y="251"
                fill="#68f12b"
                fontSize="9.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {wifiOff ? 'RUNNING OFFLINE AT FULL SPEED' : 'RUNNING 100% ON YOUR DEVICE'}
              </text>

              {/* Faraday Bulkhead Socket at x=612 */}
              <g data-testid="flow-airgap-deflection">
                <rect
                  x="604"
                  y="146"
                  width="16"
                  height="44"
                  rx="4"
                  fill="#143520"
                  stroke="#68f12b"
                  strokeWidth="1.8"
                />
                {!wifiOff && (
                  <path
                    d="M 624 138 C 634 155, 634 181, 624 198"
                    fill="none"
                    stroke="#68f12b"
                    strokeWidth="2.5"
                  />
                )}
              </g>

              {/* Physical Cloud Plug & Cord (retracts cleanly when Wi-Fi is switched OFF) */}
              <g className={`cord-plug-group ${wifiOff ? 'cord-plug-unplugged' : ''}`}>
                <rect
                  x="628"
                  y="154"
                  width="26"
                  height="28"
                  rx="4"
                  fill="#1a0a0c"
                  stroke={wifiOff ? '#dad0a7' : '#f87171'}
                  strokeOpacity={wifiOff ? 0.45 : 0.85}
                  strokeWidth="1.6"
                />
                <line
                  x1="620"
                  y1="162"
                  x2="628"
                  y2="162"
                  stroke="#dad0a7"
                  strokeOpacity={wifiOff ? 0.5 : 0.8}
                  strokeWidth="2.5"
                />
                <line
                  x1="620"
                  y1="174"
                  x2="628"
                  y2="174"
                  stroke="#dad0a7"
                  strokeOpacity={wifiOff ? 0.5 : 0.8}
                  strokeWidth="2.5"
                />
                <path
                  d="M 654 168 C 685 168, 700 168, 732 168"
                  fill="none"
                  stroke={wifiOff ? '#dad0a7' : '#f87171'}
                  strokeOpacity={wifiOff ? 0.22 : 0.55}
                  strokeDasharray="5 5"
                  strokeWidth="2"
                />
                {!wifiOff && !prefersReducedMotion && pulseSeq > 0 && (
                  <circle key={`cloud-probe-${pulseSeq}`} r="4" fill="#f87171" opacity="0">
                    <animate
                      attributeName="opacity"
                      values="0;1;1;0"
                      keyTimes="0;0.1;0.85;1"
                      dur="1.2s"
                      repeatCount="2"
                      fill="freeze"
                    />
                    <animateMotion
                      dur="1.2s"
                      repeatCount="2"
                      fill="freeze"
                      path="M 730 168 L 630 168 L 668 202"
                    />
                  </circle>
                )}
              </g>

              {wifiOff && (
                <text
                  x="642"
                  y="138"
                  textAnchor="middle"
                  fill="#68f12b"
                  fontSize="10"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  CORD PULLED
                </text>
              )}

              {/* External Cloud Rack */}
              <g opacity={wifiOff ? '0.24' : '0.72'}>
                <rect
                  x="732"
                  y="112"
                  width="166"
                  height="112"
                  rx="14"
                  fill="#1a0a0c"
                  stroke="#f87171"
                  strokeDasharray="5 4"
                  strokeWidth="1.5"
                />
                <text
                  x="815"
                  y="156"
                  textAnchor="middle"
                  fill="#fca5a5"
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  EXTERNAL CLOUD
                </text>
                <text
                  x="815"
                  y="177"
                  textAnchor="middle"
                  fill="#fecaca"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {wifiOff ? 'NO INTERNET SIGNAL' : 'BLOCKED AT SHIELD'}
                </text>
                <text
                  x="815"
                  y="197"
                  textAnchor="middle"
                  fill="#dad0a7"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  0 BYTES RECEIVED
                </text>
              </g>
            </svg>
          </div>

          {/* Minimal Hardware Proof Strip */}
          <div className="chande-perforated-dark px-5 py-3.5 bg-[#0a1f10] flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
            <span
              data-testid="flow-airgap-badge"
              className="inline-flex items-center gap-2 text-[#68f12b] font-bold"
            >
              <ShieldCheck size={16} weight="duotone" />
              <span>OUTBOUND TRAFFIC: 0.00 KB</span>
            </span>

            <span className="inline-flex items-center gap-2 text-[#dad0a7]">
              {wifiOff ? (
                <>
                  <WifiSlash size={15} weight="bold" className="text-[#68f12b]" />
                  <span>Unplugged — cached search, WebGPU &amp; Ollama need zero internet</span>
                </>
              ) : (
                <span>Local-first by default · Optional GitHub &amp; OpenAI-compatible endpoints</span>
              )}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
