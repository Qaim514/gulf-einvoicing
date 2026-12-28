import { NavLink } from 'react-router';

function Tabs({ label, pages }: { label: string; pages: readonly (readonly [string, string])[] }) {
  return (
    <nav className="tabs" aria-label={label}>
      {pages.map(([to, name]) => (
        <NavLink key={to} to={to}>
          {name}
        </NavLink>
      ))}
    </nav>
  );
}

export const ChecksNav = () => (
  <Tabs
    label="Checks"
    pages={[
      ['/checks/compare', 'Compare'],
      ['/checks/rules', 'Rule versions'],
      ['/checks/history', 'History'],
    ]}
  />
);
export const ConnectNav = () => (
  <Tabs
    label="Connect"
    pages={[
      ['/connect/keys', 'API keys'],
      ['/connect/webhooks', 'Webhooks'],
      ['/connect/links', 'Other systems'],
      ['/connect/shops', 'Shop computers'],
    ]}
  />
);
export const PurchasingNav = () => (
  <Tabs
    label="Purchasing"
    pages={[
      ['/purchasing/invoices', 'Invoices from suppliers'],
      ['/purchasing/orders', 'Purchase orders'],
      ['/purchasing/suppliers', 'Suppliers'],
    ]}
  />
);
