import { useQuery } from '@tanstack/react-query';
import { BookOpen, Search } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CopyButton } from '../components/agent-version';
import { agentCommands } from '../lib/agent-commands';
import { getAgentInstaller } from '../services/servers';

type Guide = { id: string; group: string; title: string; steps: string[]; command: string; result: string; warning?: string };
const installerTopics = new Set(['install', 'update', 'mode-admin', 'mode-standard', 'uninstall']);
const getGuides = (commands: ReturnType<typeof agentCommands>): Guide[] => [
  { id: 'install', group: 'Cài đặt và quyền', title: 'Cài đặt Agent', steps: ['Tạo VPS trong bảng điều khiển và lấy mã đăng ký.', 'SSH vào VPS Ubuntu có systemd. Chạy lệnh, chọn chế độ trong menu và nhập mã đăng ký khi được hỏi.'],
    command: commands.install, result: 'Dịch vụ vpshub-agent được bật và VPS xuất hiện trực tuyến.', warning: 'Enter chọn Administrator, cho phép dịch vụ chạy bằng root. Mã đăng ký chỉ dùng một lần.' },
  { id: 'permissions', group: 'Cài đặt và quyền', title: 'Administrator và Standard', steps: ['Mở tab Agent để xem chế độ, user, UID và phạm vi filesystem được báo cáo.', 'Dùng lệnh sau qua SSH để kiểm tra cấu hình systemd.'],
    command: commands.filesystem, result: 'Administrator chạy bằng root và áp dụng các vùng bảo vệ của Agent. Standard dùng quyền Linux và sandbox systemd của tài khoản vpshub-agent.' },
  { id: 'update', group: 'Cài đặt và quyền', title: 'Cập nhật Agent', steps: ['Kiểm tra bản cập nhật đã được xác minh trong tab Agent.', 'SSH vào VPS và chạy installer. Nếu là lần đầu lên bản hỗ trợ chế độ quyền, chọn tại menu.'],
    command: commands.update, result: 'Binary được xác minh trước khi thay thế. Các lần cập nhật sau giữ chế độ đã chọn và danh tính Agent.' },
  { id: 'mode-admin', group: 'Cài đặt và quyền', title: 'Chuyển sang Administrator', steps: ['Cập nhật Agent lên bản đã hỗ trợ chuyển chế độ.', 'SSH vào VPS, chạy lệnh và làm mới tab Agent.'],
    command: commands.mode('admin'), result: 'Dịch vụ khởi động lại dưới root với cùng danh tính.', warning: 'Chọn Administrator khi bạn muốn tài khoản VPSHub quản lý filesystem VPS bằng quyền root.' },
  { id: 'mode-standard', group: 'Cài đặt và quyền', title: 'Chuyển sang Standard', steps: ['SSH vào VPS đang chạy bản Agent hỗ trợ chuyển chế độ.', 'Chạy lệnh và kiểm tra tab Agent sau khi dịch vụ khởi động lại.'],
    command: commands.mode('standard'), result: 'Dịch vụ chạy bằng vpshub-agent. Quyền ghi phụ thuộc workspace, quyền Linux và sandbox.' },
  { id: 'start', group: 'Vận hành', title: 'Khởi động Agent', steps: ['SSH vào VPS. Chạy lệnh nếu dịch vụ đang dừng.'], command: commands.start, result: 'Dịch vụ chuyển sang active và kết nối lại.' },
  { id: 'stop', group: 'Vận hành', title: 'Dừng Agent', steps: ['SSH vào VPS. Chạy lệnh khi cần tạm dừng quản lý từ VPSHub.'], command: commands.stop, result: 'Dịch vụ dừng đến khi được khởi động lại.', warning: 'Các tác vụ đang chạy có thể bị gián đoạn.' },
  { id: 'restart', group: 'Vận hành', title: 'Khởi động lại Agent', steps: ['SSH vào VPS và chạy lệnh.'], command: commands.restart, result: 'Dịch vụ khởi động lại với cấu hình và chế độ đã lưu.' },
  { id: 'status', group: 'Vận hành', title: 'Kiểm tra trạng thái Agent', steps: ['SSH vào VPS và kiểm tra trạng thái dịch vụ.'], command: commands.status, result: 'Tìm dòng active (running), PID và các thông báo gần nhất.' },
  { id: 'logs', group: 'Vận hành', title: 'Xem nhật ký Agent', steps: ['SSH vào VPS, chạy lệnh và xem lỗi gần nhất.'], command: commands.logs, result: 'Journal in tối đa 80 dòng gần nhất của Agent.' },
  { id: 'version', group: 'Vận hành', title: 'Kiểm tra phiên bản Agent', steps: ['SSH vào VPS và gọi binary đã cài.'], command: commands.version, result: 'Binary mới hỗ trợ cờ này và in phiên bản ngay cả khi VPS không kết nối Backend.' },
  { id: 'resources', group: 'Vận hành', title: 'Kiểm tra CPU và RAM Agent', steps: ['SSH vào VPS trong lúc Agent đang chạy.', 'Chạy các dòng lệnh để xem số liệu systemd và tiến trình.'], command: commands.resources, result: 'CPUUsageNSec là thời gian CPU tích lũy. RSS trong ps tính bằng KiB.' },
  { id: 'uninstall', group: 'Vận hành', title: 'Gỡ cài đặt Agent', steps: ['SSH vào đúng VPS. Chạy installer với tùy chọn gỡ.'], command: commands.uninstall, result: 'Installer thu hồi kết nối Agent, dừng dịch vụ và gỡ binary. Lịch sử VPS còn trên Backend.', warning: 'VPSHub sẽ mất kết nối quản lý với Agent này.' },
  { id: 'connection', group: 'Khắc phục sự cố', title: 'Agent mất kết nối', steps: ['SSH vào VPS và kiểm tra trạng thái, nhật ký.', 'Kiểm tra đồng hồ máy và kết nối HTTPS theo lỗi trong nhật ký. Sau khi xử lý, làm mới trạng thái trong VPSHub.'], command: `${commands.status}\n${commands.logs}`, result: 'Bạn xác định được lỗi khởi động, xác thực hoặc transport.' },
  { id: 'file-manager', group: 'Khắc phục sự cố', title: 'File Manager báo thiếu quyền', steps: ['So sánh quyền tại đường dẫn trong File Manager với cấu hình systemd qua SSH.', 'Nếu Standard bị giới hạn bởi sandbox, cân nhắc hướng dẫn chuyển sang Administrator. Kiểm tra lại đường dẫn sau khi dịch vụ kết nối.'], command: commands.filesystem, result: 'Bạn thấy user dịch vụ và các giới hạn sandbox. Mount chỉ đọc và vùng bảo vệ vẫn hạn chế thao tác.' },
];
const searchable = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replaceAll('đ', 'd');

export default function HelpPage() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const topic = params.get('topic');
  const guides = getGuides(agentCommands());
  const groups = [...new Set(guides.map(guide => guide.group))];
  const found = guides.filter(guide => (!group || guide.group === group) &&
    searchable([guide.title, ...guide.steps, guide.result].join(' ')).includes(searchable(search.trim())));
  const selected = found.find(guide => guide.id === topic) ?? found[0];
  const needsInstaller = Boolean(selected && installerTopics.has(selected.id));
  const installer = useQuery({ queryKey: ['agent-installer'], queryFn: ({ signal }) => getAgentInstaller(signal),
    enabled: needsInstaller, staleTime: 15 * 60_000, retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false });
  const command = needsInstaller && installer.data?.installerUrl
    ? getGuides(agentCommands(installer.data.installerUrl)).find(guide => guide.id === selected?.id)?.command
    : selected?.command;
  const card = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0d1424]';
  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex min-w-48 flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
        <Search className="size-4 shrink-0" aria-hidden />
        <input type="search" aria-label="Tìm hướng dẫn" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Tìm hướng dẫn…" className="min-h-10 min-w-0 flex-1 bg-transparent text-sm" />
      </label>
      <select aria-label="Danh mục" value={group} onChange={event => setGroup(event.target.value)}
        className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900">
        <option value="">Tất cả danh mục</option>
        {groups.map(item => <option key={item}>{item}</option>)}
      </select>
    </div>
    {selected ? <div className="grid min-w-0 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Danh sách hướng dẫn" className={`${card} max-h-64 space-y-3 overflow-auto lg:max-h-[36rem]`}>
        {groups.map(item => {
          const entries = found.filter(guide => guide.group === item);
          return entries.length > 0 && <section key={item}>
            <h2 className="px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">{item}</h2>
            {entries.map(guide => <button key={guide.id} type="button" aria-current={selected.id === guide.id || undefined}
              onClick={() => setParams({ topic: guide.id }, { replace: true })}
              className={`block w-full rounded-md px-2 py-1.5 text-left text-sm ${selected.id === guide.id
                ? 'bg-blue-50 font-semibold text-blue-800 dark:bg-blue-500/20 dark:text-blue-200'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{guide.title}</button>)}
          </section>;
        })}
      </nav>
      <article className={`${card} space-y-4`}>
        <h2 className="flex items-start gap-2 text-lg font-semibold"><BookOpen className="mt-1 size-5 shrink-0 text-blue-600" />{selected.title}</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm">{selected.steps.map(step => <li key={step}>{step}</li>)}</ol>
        {needsInstaller && installer.isPending ? <p role="status" className="text-sm">Đang tải địa chỉ installer…</p> : command && <>
          <pre className="max-w-full whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-950"><code>{command}</code></pre>
          <CopyButton key={command} value={command} label="Sao chép câu lệnh" />
        </>}
        <p className="text-sm"><strong>Kết quả mong đợi</strong> · {selected.result}</p>
        {selected.warning && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">{selected.warning}</p>}
      </article>
    </div> : <p role="status" className={card}>Không tìm thấy hướng dẫn phù hợp.</p>}
  </div>;
}
