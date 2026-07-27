import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Bootstrap MUST load before our own theme CSS. Several of our custom class
// names collide with Bootstrap's own component classes (e.g. `.nav-link`),
// and CSS resolves same-specificity ties by source order — whichever
// stylesheet loads LAST wins. Previously Bootstrap was imported from inside
// App.jsx, which loaded AFTER index.css, so Bootstrap's default `.nav-link`
// color/padding silently overrode the navbar's own styling (this is what
// caused the navbar text to disappear). Loading Bootstrap first here, and
// our theme after, guarantees our theme always wins those collisions.
import 'bootstrap/dist/css/bootstrap.min.css'
import 'bootstrap/dist/js/bootstrap.bundle.min.js'
import './index.css'
import './styles/brand.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
