import { NavLink } from 'react-router';

const PAGES = [
  ['/checks/compare', 'Compare'],
  ['/checks/rules', 'Rule versions'],
  ['/checks/history', 'History'],
] as const;

export function ChecksNav() {
  return (
    <nav className="tabs" aria-label="Checks">
      {PAGES.map(([to, label]) => (
        <NavLink key={to} to={to}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
