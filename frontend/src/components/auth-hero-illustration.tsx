import authHeroDark from '../assets/auth-hero-dark.png';
import authHeroLight from '../assets/auth-hero-light.png';

export function AuthHeroIllustration() {
  return (
    <div className="relative mx-auto flex h-[240px] w-full max-w-[400px] items-center justify-center select-none xl:h-[280px]">
      {/* Ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-64 w-64 rounded-full bg-gradient-to-tr from-cyan-400/25 via-blue-500/25 to-violet-500/25 blur-3xl dark:from-cyan-400/30 dark:via-blue-500/30 dark:to-violet-600/35"
      />

      <img
        src={authHeroLight}
        alt=""
        aria-hidden="true"
        className="animate-float-slow relative z-10 block h-auto max-h-full w-[330px] object-contain drop-shadow-[0_20px_34px_rgba(37,99,235,0.18)] xl:w-[390px] dark:hidden"
      />
      <img
        src={authHeroDark}
        alt=""
        aria-hidden="true"
        className="animate-float-slow relative z-10 hidden h-auto max-h-full w-[330px] object-contain drop-shadow-[0_24px_42px_rgba(56,189,248,0.22)] xl:w-[390px] dark:block"
      />
    </div>
  );
}
