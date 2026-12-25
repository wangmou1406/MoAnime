import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import MoApp from './mo/MoApp';
import 'glisse/styles.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/pages-more.css';
import './styles/overlays.css';
import './styles/personalization.css';
import './styles/rail.css';
import './styles/responsive.css';
import './styles/koi.css';
import './styles/motion.css';
import './mo/player.css';
import './mo/mo.css';
import './styles/glisse.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MoApp />
  </StrictMode>,
);
