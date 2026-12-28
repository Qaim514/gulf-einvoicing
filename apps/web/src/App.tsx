import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router';
import { api, ApiError } from './api';
import { AddCompanyPage } from './pages/AddCompanyPage';
import { AuditPage } from './pages/AuditPage';
import { CompanyPage } from './pages/CompanyPage';
import { ComparePage } from './pages/ComparePage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { ImportPage } from './pages/ImportPage';
import { InvoiceFormPage } from './pages/InvoiceFormPage';
import { InvoicePage } from './pages/InvoicePage';
import { InvoicesPage } from './pages/InvoicesPage';
import { KeysPage } from './pages/KeysPage';
import { LinksPage } from './pages/LinksPage';
import { LoginPage } from './pages/LoginPage';
import { ProductsPage } from './pages/ProductsPage';
import { RegisterPage } from './pages/RegisterPage';
import { PurchaseOrderFormPage, PurchaseOrderPage } from './pages/PurchaseOrderPage';
import { PurchaseOrdersPage } from './pages/PurchaseOrdersPage';
import { ReceivedInvoicePage } from './pages/ReceivedInvoicePage';
import { ReceivedPage } from './pages/ReceivedPage';
import { RulesPage } from './pages/RulesPage';
import { ShopDevicesPage } from './pages/ShopDevicesPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { TestProviderPage } from './pages/TestProviderPage';
import { WebhooksPage } from './pages/WebhooksPage';
import { SessionContext } from './session';
import type { Session } from './types';

export function App() {
  const session = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Session>('/auth/me'),
    staleTime: 60_000,
  });
  if (session.isPending) return null;
  if (!session.data) {
    if (session.error instanceof ApiError && session.error.status !== 401)
      return <p className="notice bad start-problem">{session.error.message}</p>;
    return (
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <SessionContext value={session.data}>
      <TopBar session={session.data} />
      <main>
        {session.data.isTest && (
          <p className="notice wait">
            You are in a test company. Its tax number is invented and nothing here is real.
          </p>
        )}
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/invoices/new" element={<InvoiceFormPage />} />
          <Route path="/invoices/import" element={<ImportPage />} />
          <Route path="/invoices/:id" element={<InvoicePage />} />
          <Route path="/invoices/:id/edit" element={<InvoiceFormPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/company" element={<CompanyPage />} />
          <Route path="/purchasing" element={<Navigate to="/purchasing/invoices" replace />} />
          <Route path="/purchasing/invoices" element={<ReceivedPage />} />
          <Route path="/purchasing/invoices/:id" element={<ReceivedInvoicePage />} />
          <Route path="/purchasing/orders" element={<PurchaseOrdersPage />} />
          <Route path="/purchasing/orders/new" element={<PurchaseOrderFormPage />} />
          <Route path="/purchasing/orders/:id" element={<PurchaseOrderPage />} />
          <Route path="/purchasing/orders/:id/edit" element={<PurchaseOrderFormPage />} />
          <Route path="/purchasing/suppliers" element={<SuppliersPage />} />
          <Route path="/companies/new" element={<AddCompanyPage />} />
          <Route path="/checks" element={<Navigate to="/checks/compare" replace />} />
          <Route path="/checks/compare" element={<ComparePage />} />
          <Route path="/checks/rules" element={<RulesPage />} />
          <Route path="/checks/history" element={<AuditPage />} />
          <Route path="/connect" element={<Navigate to="/connect/keys" replace />} />
          <Route path="/connect/keys" element={<KeysPage />} />
          <Route path="/connect/links" element={<LinksPage />} />
          <Route path="/connect/shops" element={<ShopDevicesPage />} />
          <Route path="/connect/webhooks" element={<WebhooksPage />} />
          <Route path="/test-provider" element={<TestProviderPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </SessionContext>
  );
}

const LINKS = [
  ['/', 'Today'],
  ['/invoices', 'Invoices'],
  ['/purchasing', 'Purchasing'],
  ['/customers', 'Customers'],
  ['/products', 'Products'],
  ['/checks', 'Checks'],
  ['/company', 'Company'],
  ['/connect', 'Connect'],
  ['/test-provider', 'Test provider'],
] as const;

/** Pages about the whole company. People who work in one branch do not have them. */
const FOR_ALL_BRANCHES = new Set<string>(['/purchasing', '/checks', '/company']);
/** Keys and links give access to the whole company. */
const FOR_OWNERS = new Set<string>(['/connect']);

function TopBar({ session }: { session: Session }) {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const logOut = async () => {
    await api.post('/auth/logout');
    navigate('/');
    queries.clear();
  };
  return (
    <header className="top-bar">
      <span className="brand">
        Gulf e-invoicing
        <CompanySwitch session={session} />
      </span>
      <nav aria-label="Main">
        {LINKS.filter(
          ([to]) =>
            (!session.branchId || !FOR_ALL_BRANCHES.has(to)) &&
            (session.role === 'owner' || !FOR_OWNERS.has(to)),
        ).map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'}>
            {label}
          </NavLink>
        ))}
      </nav>
      <span className="who">{session.fullName}</span>
      <button className="on-ink" onClick={logOut}>
        Log out
      </button>
    </header>
  );
}

interface CompanyRow {
  id: string;
  legalName: string;
  country: 'SA' | 'AE';
}
/** Everything on the screen belongs to one company, so opening another one starts all pages again. */
function CompanySwitch({ session }: { session: Session }) {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ['companies'],
    queryFn: () => api.get<CompanyRow[]>('/companies'),
  });
  const open = async (id: string) => {
    if (id === 'new') return navigate('/companies/new');
    await api.post(`/companies/${id}/open`);
    navigate('/');
    await queries.resetQueries();
  };
  const companies = data ?? [
    { id: session.companyId, legalName: session.companyName, country: session.country },
  ];
  return (
    <select
      className="company-switch"
      aria-label="Company"
      value={session.companyId}
      onChange={(event) => void open(event.target.value)}
    >
      {companies.map((company) => (
        <option key={company.id} value={company.id}>
          {company.legalName} ({company.country === 'SA' ? 'Saudi Arabia' : 'UAE'})
        </option>
      ))}
      <option value="new">Add a company</option>
    </select>
  );
}
