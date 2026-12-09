import { createRoot } from 'react-dom/client';
import '../../styles/tokens.css';
import { initTheme } from '../../lib/theme';
import { GitHubApp } from '../../screens/github/GitHubApp';
import '../../screens/github/github.css';

void initTheme();
createRoot(document.getElementById('root')!).render(<GitHubApp />);
