import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles.css';
import './styles.css';
import { PrototypeApp } from './PrototypeApp';

ReactDOM.createRoot(document.getElementById('prototype-root')!).render(
  <React.StrictMode>
    <PrototypeApp />
  </React.StrictMode>,
);
