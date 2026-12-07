import type { LucideIcon } from 'lucide-react';
import { EmptyState } from '../components/empty-state';

type FeatureUnavailablePageProps = {
  title: string;
  description: string;
  icon: LucideIcon;
};

export function FeatureUnavailablePage({ title, icon }: FeatureUnavailablePageProps) {
  return (
    <div className="w-full space-y-6">
      <EmptyState
        icon={icon}
        badge="Tính năng chưa khả dụng"
        title={`${title} đang được phát triển`}
        description="Backend hiện chưa cung cấp API cho phân hệ này. Giao diện sẽ tự động kích hoạt ngay khi API tương ứng được triển khai."
      />
    </div>
  );
}
