import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GermanTutorScreen } from './components/GermanTutorScreen';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <StrictMode>
    <GermanTutorScreen />
  </StrictMode>,
);
