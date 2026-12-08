import { ScanText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { routeToHash, type AppRoute } from '../routing/routes';

type NavigationSection = 'templates' | 'extract';

const NAVIGATION_ITEMS: { section: NavigationSection; route: AppRoute }[] = [
  { section: 'templates', route: { name: 'templates' } },
  { section: 'extract', route: { name: 'extract' } },
];

const getSection = (route: AppRoute): NavigationSection =>
  route.name === 'extract' ? 'extract' : 'templates';

export const AppHeader = ({ currentRoute }: { currentRoute: AppRoute }) => {
  const { t } = useTranslation();
  const currentSection = getSection(currentRoute);

  return (
    <header className="app-header">
      <div className="app-header__bar">
        <div className="app-header__inner">
          <p className="app-header__brand">
            <ScanText aria-hidden="true" className="icon icon--md" />
            {t('app.title')}
          </p>
        </div>
      </div>
      <nav aria-label={t('nav.label')} className="app-nav">
        <ul className="app-nav__list">
          {NAVIGATION_ITEMS.map(({ section, route }) => (
            <li key={section}>
              <a
                className="app-nav__link"
                href={routeToHash(route)}
                aria-current={section === currentSection ? 'page' : undefined}
              >
                {t(`nav.${section}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
};
