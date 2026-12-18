import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { LanguageProvider } from './context/LanguageContext.jsx';
import './index.css';
import { SharedTripPage } from './components/TripShare.jsx';

const isSharedTrip = window.location.hash.startsWith('#trip=');

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LanguageProvider>
      {isSharedTrip ? <SharedTripPage /> : <App />}
    </LanguageProvider>
  </React.StrictMode>
);

