import { Activity, Boxes, Cpu, FolderGit2, GitBranch, Globe, LayoutTemplate, Network, ShieldCheck } from 'lucide-react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../layouts/app-layout';
import { AuthLayout } from '../layouts/auth-layout';
import { DashboardPage } from '../pages/dashboard-page';
import { FeatureUnavailablePage } from '../pages/feature-unavailable-page';
import { LoginPage } from '../pages/login-page';
import { PlaceholderPage } from '../pages/placeholder';
import { ProfilePage } from '../pages/profile-page';
import { RegisterPage } from '../pages/register-page';
import { ServerDetailPage } from '../pages/server-detail-page';
import { ServersPage } from '../pages/servers-page';
import { SettingsPage } from '../pages/settings-page';
import { ProtectedRoute } from './protected-route';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="servers" element={<ServersPage />} />
          <Route path="servers/:id" element={<ServerDetailPage />} />
          <Route
            path="activity"
            element={
              <FeatureUnavailablePage
                title="Nhật ký hoạt động"
                description="Theo dõi lịch sử thao tác hệ thống, đăng nhập và triển khai trên các máy chủ."
                icon={Activity}
              />
            }
          />
          <Route
            path="projects"
            element={
              <FeatureUnavailablePage
                title="Dự án"
                description="Quản lý danh sách dự án và dịch vụ đang chạy trên các VPS."
                icon={FolderGit2}
              />
            }
          />
          <Route
            path="deploy"
            element={
              <FeatureUnavailablePage
                title="Git & Deploy"
                description="Kết nối kho mã nguồn Git và tự động triển khai ứng dụng lên VPS."
                icon={GitBranch}
              />
            }
          />
          <Route
            path="domains"
            element={
              <FeatureUnavailablePage
                title="Tên miền"
                description="Cấu hình tên miền và ánh xạ bản ghi DNS cho ứng dụng trên VPS."
                icon={Globe}
              />
            }
          />
          <Route
            path="proxy"
            element={
              <FeatureUnavailablePage
                title="Reverse Proxy"
                description="Quản lý cấu hình Nginx / Reverse Proxy và định tuyến lưu lượng."
                icon={Network}
              />
            }
          />
          <Route
            path="ssl"
            element={
              <FeatureUnavailablePage
                title="SSL & Chứng chỉ"
                description="Cấp phát và gia hạn chứng chỉ SSL/TLS tự động."
                icon={ShieldCheck}
              />
            }
          />
          <Route
            path="apps"
            element={
              <FeatureUnavailablePage
                title="Trung tâm phần mềm"
                description="Cài đặt nhanh Docker, Nginx, cơ sở dữ liệu và các dịch vụ phổ biến."
                icon={Boxes}
              />
            }
          />
          <Route
            path="templates"
            element={
              <FeatureUnavailablePage
                title="Mẫu cài đặt"
                description="Thư viện mẫu cấu hình triển khai nhanh cho các stack phổ biến."
                icon={LayoutTemplate}
              />
            }
          />
          <Route
            path="agents"
            element={
              <FeatureUnavailablePage
                title="Quản lý Agent"
                description="Theo dõi trạng thái, phiên bản và khóa kết nối của VPSHub Agent."
                icon={Cpu}
              />
            }
          />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<PlaceholderPage title="Không tìm thấy trang" />} />
        </Route>
      </Route>
    </Routes>
  );
}
