import React, { useCallback, useState } from 'react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { ArchitecturePillars } from './components/ArchitecturePillars';
import { ChunkComparisonVisualizer } from './components/ChunkComparisonVisualizer';
import { StrataShowcase } from './components/StrataShowcase';
import { ArchitectureFlow } from './components/ArchitectureFlow';
import { TerminalQuickStart } from './components/TerminalQuickStart';
import { Footer } from './components/Footer';

export const App: React.FC = () => {
  const [strataReplayTrigger, setStrataReplayTrigger] = useState(0);

  const handleExploreStrata = useCallback(() => {
    setStrataReplayTrigger((prev) => prev + 1);
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main id="main-content" className="flex-1">
        <Hero onExploreStrata={handleExploreStrata} />
        <ArchitecturePillars />
        <ChunkComparisonVisualizer />
        <StrataShowcase externalReplaySeq={strataReplayTrigger} />
        <ArchitectureFlow />
        <TerminalQuickStart />
      </main>
      <Footer />
    </div>
  );
};

export default App;
