import AdminDashboard from './AdminDashboard';
import AdminDashboardErrorBoundary from './AdminDashboardErrorBoundary';

export default function AdminDashboardPanel() {
  return (
    <AdminDashboardErrorBoundary>
      <AdminDashboard />
    </AdminDashboardErrorBoundary>
  );
}