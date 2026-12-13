import { createRoot } from 'react-dom/client';
import { App } from '../App.tsx';
import type { RawTaxonomy } from '../lib/types.ts';
import { household } from './household.ts';
import '../styles.css';

declare const DEMO_TAXONOMY: RawTaxonomy;

createRoot(document.getElementById('root')!).render(<App demo={household(DEMO_TAXONOMY)} />);
