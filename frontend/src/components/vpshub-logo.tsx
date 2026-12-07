import vpshubLogoImg from '../assets/vpshub-logo.png';

type MarkProps = {
  className?: string;
};

export function VpsHubMark({ className = 'h-12 w-12' }: MarkProps) {
  return (
    <img
      src={vpshubLogoImg}
      alt=""
      aria-hidden="true"
      className={`${className} object-contain select-none`}
    />
  );
}

type LogoProps = {
  size?: 'sm' | 'md' | 'lg';
};

export function VpsHubLogo({ size = 'md' }: LogoProps) {
  const iconSize = size === 'sm' ? 'h-10 w-10' : size === 'lg' ? 'h-14 w-14' : 'h-12 w-12';
  const textSize = size === 'sm' ? 'text-2xl' : size === 'lg' ? 'text-[2rem]' : 'text-[1.75rem]';

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <VpsHubMark className={iconSize} />
      <span className={`${textSize} font-bold tracking-tight leading-none`}>
        <span className="text-slate-900 dark:text-white">VPS</span>
        <span className="bg-gradient-to-r from-blue-600 to-violet-600 bg-clip-text text-transparent dark:from-blue-400 dark:to-violet-400">
          Hub
        </span>
      </span>
    </span>
  );
}
