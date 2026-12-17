import { ArrowRight, BookOpenText, CalendarDays, CheckCircle2, Download, Info, ShieldCheck, Store, Users } from 'lucide-react';
import { Link } from 'react-router-dom';

import { PageShell } from '../components/layout/PageShell';
import { currentRelease } from '../config/release';
import { systemReleaseHistory, systemVersion } from '../config/version';
import { useAuth } from '../features/auth/AuthContext';
import { getAndroidApkDownloadUrl, getAndroidShellInfo } from '../lib/androidShell';

export function AboutSystemPage() {
  const auth = useAuth();
  const isAdmin = auth.profile?.role === 'admin';
  const androidShell = getAndroidShellInfo();
  const apkNeedsUpdate = androidShell.isAndroidApp
    && (!androidShell.shellVersion || androidShell.shellVersion !== currentRelease.version);

  return (
    <PageShell eyebrow="门店运营系统" title="关于系统" backTo="/app/account" contentGapClassName="gap-3">
      <section className="ui-card p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Store className="h-7 w-7" aria-hidden="true" /></div>
          <div>
            <h2 className="text-lg font-bold text-ink">门店运营系统</h2>
            <p className="mt-1 text-sm font-semibold text-brand-700">当前版本：{systemVersion}</p>
            {androidShell.isAndroidApp ? (
              <p className="mt-0.5 text-xs font-medium text-slate-600">
                安卓安装包：{androidShell.shellVersion ? `v${androidShell.shellVersion}` : '旧版本（需更新）'}
              </p>
            ) : null}
          </div>
        </div>
        <p className="mt-4 text-sm leading-7 text-slate-600">用于门店点货、订货、到货、任务、公告、SOP、考勤、自主延时工作和预估工资等日常协作。当前账号可查看与角色对应的功能和使用说明。</p>
        {apkNeedsUpdate ? (
          <a
            className="ui-button-secondary mt-3 inline-flex w-full sm:w-auto"
            download
            href={getAndroidApkDownloadUrl(currentRelease.environment, currentRelease.version, true)}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            下载新版安卓 APP（v{currentRelease.version}）
          </a>
        ) : null}
      </section>

      <section aria-labelledby="manuals-title" className="space-y-3">
        <div className="flex items-center gap-2 px-1"><BookOpenText className="h-5 w-5 text-brand-700" aria-hidden="true" /><h2 className="font-bold text-ink" id="manuals-title">系统使用说明</h2></div>
        <p className="px-1 text-sm leading-6 text-slate-500">说明文档保存在系统中，每次打开都会读取最新内容。支持关键词搜索、手机阅读和打印。</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Link className="ui-card group flex items-center gap-3 p-4 transition hover:border-brand-200 hover:shadow-md" to="/app/account/about/manual/staff-manager-guide">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Users className="h-5 w-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block font-bold text-ink">员工与店长使用说明</span><span className="mt-1 block text-xs leading-5 text-slate-500">日常点货、到货、任务、公告与 SOP 操作</span></span>
            <ArrowRight className="h-5 w-5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-brand-700" aria-hidden="true" />
          </Link>
          {isAdmin ? <Link className="ui-card group flex items-center gap-3 p-4 transition hover:border-brand-200 hover:shadow-md" to="/app/account/about/manual/admin-guide">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block font-bold text-ink">管理员使用说明</span><span className="mt-1 block text-xs leading-5 text-slate-500">任务、货品、账号、到货、公告与 SOP 管理</span></span>
            <ArrowRight className="h-5 w-5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-brand-700" aria-hidden="true" />
          </Link> : null}
        </div>
      </section>

      {isAdmin ? <section aria-labelledby="release-history-title" className="space-y-3">
        <div className="flex items-center gap-2 px-1"><Info className="h-5 w-5 text-brand-700" aria-hidden="true" /><h2 className="font-bold text-ink" id="release-history-title">版本更新记录</h2></div>
        {systemReleaseHistory.map((release, index) => (
          <article className="ui-card p-4" key={release.version}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-ink">{release.title}</h3>{index === 0 ? <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">当前版本</span> : null}</div><p className="mt-1 text-sm font-semibold text-brand-700">{release.version}</p></div>
              <p className="flex shrink-0 items-center gap-1 text-xs text-slate-500"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{release.date}</p>
            </div>
            <ul className="mt-3 space-y-2 border-t border-line pt-3">
              {release.highlights.map((highlight) => <li className="flex items-start gap-2 text-sm leading-6 text-slate-600" key={highlight}><CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" /><span>{highlight}</span></li>)}
            </ul>
          </article>
        ))}
      </section> : null}
    </PageShell>
  );
}
