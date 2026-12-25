import { GButton, GInput, GSelect, GlassPanel, LGSwitch } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, FlaskConical, Plus, Settings2, Trash2, Upload, Wand2 } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Modal } from '../../components/Modal';
import { useMo } from '../store';
import { api } from '../api';
import type { Source, SourceType } from '../types';
import { cn } from '../../lib/format';

interface SourceForm { name: string; type: string; base_url: string; note: string; enabled: boolean; configText: string }

function defaultsFor(type: SourceType | undefined): string {
  if (!type?.config_schema) return '{}';
  const obj: Record<string, unknown> = {};
  for (const f of type.config_schema) if (f.default !== undefined) obj[f.key] = f.default;
  return JSON.stringify(obj, null, 2);
}

export function SourcesPage() {
  const { sources, sourceTypes, settings, loadSources, toast, confirm } = useMo();
  const [editing, setEditing] = useState<{ id: number | null; form: SourceForm } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [overwrite, setOverwrite] = useState(true);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [report, setReport] = useState<{ name: string; data: any } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { void loadSources(); }, [loadSources]);

  const enabledCount = sources.filter((s) => s.enabled).length;

  const reorder = async (list: Source[]) => {
    setBusy(true);
    const res = await api('/api/sources/reorder', 'POST', {
      items: list.map((s) => ({ id: s.id, enabled: s.enabled, hidden: !!s.hidden, ad_flag: !!s.ad_flag })),
    });
    setBusy(false);
    if (!res.ok) { toast('保存排序失败', res.error, 'danger'); await loadSources(); return; }
    await loadSources();
  };

  const toggle = async (source: Source) => {
    const next = sources.map((s) => (s.id === source.id ? { ...s, enabled: !s.enabled } : s));
    await reorder(next);
    toast(source.enabled ? '已停用源' : '已启用源', source.name, 'info');
  };

  const move = async (index: number, delta: number) => {
    const j = index + delta; if (j < 0 || j >= sources.length) return;
    const next = sources.slice(); const tmp = next[index]; next[index] = next[j]; next[j] = tmp;
    await reorder(next);
  };

  const test = async (source: Source) => {
    setTestingId(source.id);
    const res = await api<any>('/api/sources/' + source.id + '/test', 'POST', settings.test_keyword ? { keyword: settings.test_keyword } : {});
    setTestingId(null);
    if (!res.ok) { toast('测试失败：' + source.name, res.error, 'danger'); return; }
    setReport({ name: source.name, data: res.data || {} });
    await loadSources();
  };

  const remove = async (source: Source) => {
    const yes = await confirm({ title: '删除动漫源「' + source.name + '」？', description: source.builtin ? '这是内置源；删除后可以通过导入或重置恢复，但不会自动回来。' : '删除后该源不再参与检索。', confirmLabel: '删除源', danger: true });
    if (!yes) return;
    const res = await api('/api/sources/' + source.id, 'DELETE');
    if (!res.ok) { toast('删除失败', res.error, 'danger'); return; }
    toast('已删除源', source.name); await loadSources();
  };

  const openAdd = () => {
    const type = sourceTypes[0];
    setEditing({ id: null, form: { name: '', type: type?.type || '', base_url: '', note: '', enabled: true, configText: defaultsFor(type) } });
  };
  const openEdit = (source: Source) => {
    setEditing({ id: source.id, form: { name: source.name || '', type: source.type || '', base_url: source.base_url || '', note: source.note || '', enabled: !!source.enabled, configText: JSON.stringify(source.config || {}, null, 2) } });
  };
  const changeType = (typeValue: string) => {
    if (!editing) return;
    const type = sourceTypes.find((t) => t.type === typeValue);
    let configText = editing.form.configText;
    try { if (!configText.trim() || configText.trim() === '{}' || Object.keys(JSON.parse(configText || '{}')).length === 0) configText = defaultsFor(type); } catch { /* ignore */ }
    setEditing({ ...editing, form: { ...editing.form, type: typeValue, configText } });
  };

  const save = async () => {
    if (!editing) return;
    const f = editing.form;
    if (!f.name.trim()) { toast('请填写源名称', undefined, 'warning'); return; }
    if (!f.base_url.trim()) { toast('请填写站点网址', undefined, 'warning'); return; }
    let config: any;
    try { config = JSON.parse(f.configText || '{}'); } catch (err: any) { toast('配置 JSON 解析失败', String(err.message || err), 'danger'); return; }
    const payload = { name: f.name.trim(), type: f.type, base_url: f.base_url.trim(), note: f.note.trim(), enabled: f.enabled, config };
    const res = editing.id ? await api('/api/sources/' + editing.id, 'PUT', payload) : await api('/api/sources', 'POST', payload);
    if (!res.ok) { toast('保存失败', res.error, 'danger'); return; }
    toast(editing.id ? '源已更新' : '已添加源', f.name.trim());
    setEditing(null); await loadSources();
  };

  const runImport = async () => {
    let parsed: any;
    try { parsed = JSON.parse(importText.trim()); } catch (err: any) { toast('JSON 解析失败', String(err.message || err), 'danger'); return; }
    const list = Array.isArray(parsed) ? parsed : (parsed.sources || [parsed]);
    const res = await api<any>('/api/sources/import', 'POST', { sources: list, overwrite });
    if (!res.ok) { toast('导入失败', res.error, 'danger'); return; }
    const d = res.data || {};
    toast('导入完成', '新增 ' + (d.created ?? 0) + ' · 更新 ' + (d.updated ?? 0) + ' · 失败 ' + (d.failed?.length ?? 0));
    setImportOpen(false); setImportText(''); await loadSources();
  };

  const sortByQuality = async () => {
    const res = await api('/api/sources/sort', 'POST', { mode: 'quality' });
    if (res.ok) { toast('已按质量分排序'); await loadSources(); } else toast('排序失败', res.error, 'danger');
  };
  const demoteAds = async () => {
    const res = await api('/api/sources/demote-ads', 'POST', {});
    if (res.ok) { toast('已降权广告源'); await loadSources(); } else toast('操作失败', res.error, 'danger');
  };

  const currentType = editing ? sourceTypes.find((t) => t.type === editing.form.type) : undefined;

  return (
    <>
      <PageHeader kicker="工作区" title="动漫源" description={'共 ' + sources.length + ' 个源 · ' + enabledCount + ' 个启用 · 拖动优先级用上移/下移或智能排序'}
        actions={<>
          <a className="btn btn-secondary btn-sm" href="/api/sources/export?download=1"><Download size={15} /> 导出</a>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setImportOpen(true)}><Upload size={15} /> 导入</GButton>
          <GButton type="button" className="btn btn-primary btn-sm" onClick={openAdd}><Plus size={15} /> 添加源</GButton>
        </>} />

      <div className="mo-toolbar-row">
        <span className="text-dim">优先级：{sources.slice(0, 4).map((s) => s.name).join(' › ')}{sources.length > 4 ? ' …' : ''}</span>
        <span className="grow" />
        <GButton type="button" className="btn btn-secondary btn-sm" onClick={sortByQuality}><Wand2 size={14} /> 按质量排序</GButton>
        <GButton type="button" className="btn btn-secondary btn-sm" onClick={demoteAds}><Settings2 size={14} /> 广告源降权</GButton>
      </div>

      <div className="mo-source-list">
        {sources.length === 0 && <GlassPanel className="panel mo-empty-block"><strong>还没有动漫源</strong><span>点击右上角「添加源」，或导入一份配置。</span></GlassPanel>}
        {sources.map((source, index) => (
          <GlassPanel key={source.id} className={cn('panel mo-source-card', !source.enabled && 'is-disabled')}>
            <div className="mo-source-index">{String(index + 1).padStart(2, '0')}</div>
            <div className="mo-source-main">
              <div className="mo-source-title">
                <h3>{source.name}</h3>
                {source.builtin && <span className="badge badge-neutral">内置</span>}
                {source.ad_flag && <span className="badge badge-warn">广告源</span>}
                {source.last_error ? <span className="badge badge-danger" title={source.last_error}>最近报错</span> : <span className="badge badge-good">可用</span>}
                <span className="badge badge-outline">{source.type_label || source.type}</span>
              </div>
              <div className="mo-source-meta">
                <span className="mono">{source.base_url || '—'}</span>
                <span>质量 {Number(source.quality || 0).toFixed(0)}</span>
                <span>成功 {source.ok_count ?? 0} · 失败 {source.fail_count ?? 0} · 命中 {source.hit_count ?? 0}</span>
                {source.last_ms ? <span>{Math.round(Number(source.last_ms))} ms</span> : null}
                {source.last_ok_at && <span>上次正常 {source.last_ok_at}</span>}
              </div>
              {source.note && <p className="mo-source-note">{source.note}</p>}
              {source.last_error && <p className="mo-source-error">最近错误：{source.last_error}</p>}
            </div>
            <div className="mo-source-ops">
              <LGSwitch checked={source.enabled} onCheckedChange={() => void toggle(source)} aria-label={'启用 ' + source.name} title={source.enabled ? '点击停用' : '点击启用'} />
              <GButton type="button" className="btn btn-secondary btn-sm" disabled={testingId === source.id} onClick={() => void test(source)}>
                <FlaskConical size={14} /> {testingId === source.id ? '测试中…' : '测试'}
              </GButton>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(source)}><Settings2 size={14} /> 编辑</GButton>
              <GButton type="button" className="icon-btn" disabled={index === 0 || busy} onClick={() => void move(index, -1)} aria-label="上移"><ArrowUp size={16} /></GButton>
              <GButton type="button" className="icon-btn" disabled={index === sources.length - 1 || busy} onClick={() => void move(index, 1)} aria-label="下移"><ArrowDown size={16} /></GButton>
              <GButton type="button" className="icon-btn is-danger" onClick={() => void remove(source)} aria-label={'删除 ' + source.name}><Trash2 size={16} /></GButton>
            </div>
          </GlassPanel>
        ))}
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} size="lg"
             title={editing?.id ? '编辑动漫源' : '添加动漫源'}
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(null)}>取消</GButton>
               <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void save()}>保存</GButton>
             </>}>
        {editing && (
          <div className="mo-form-grid">
            <label className="mo-field"><span>名称</span><GInput className="input" value={editing.form.name} onChange={(e: any) => setEditing({ ...editing, form: { ...editing.form, name: e.target.value } })} /></label>
            <label className="mo-field"><span>类型</span>
              <GSelect className="select" value={editing.form.type} onChange={(e: any) => changeType(e.target.value)}>
                {sourceTypes.map((t) => <option key={t.type} value={t.type}>{t.display_name || t.type}</option>)}
              </GSelect>
            </label>
            <label className="mo-field mo-field-wide"><span>站点网址</span><GInput className="input" value={editing.form.base_url} placeholder="https://example.com" onChange={(e: any) => setEditing({ ...editing, form: { ...editing.form, base_url: e.target.value } })} /></label>
            <label className="mo-field mo-field-wide"><span>备注</span><GInput className="input" value={editing.form.note} onChange={(e: any) => setEditing({ ...editing, form: { ...editing.form, note: e.target.value } })} /></label>
            <label className="mo-check-chip mo-field-wide"><GInput type="checkbox" checked={editing.form.enabled} onChange={(e: any) => setEditing({ ...editing, form: { ...editing.form, enabled: e.target.checked } })} /><span>启用这个源</span></label>
            {currentType?.description && <p className="mo-field-hint mo-field-wide">{currentType.description}</p>}
            {currentType?.config_schema && currentType.config_schema.length > 0 && (
              <div className="mo-field-wide mo-schema-hints">
                {currentType.config_schema.map((f) => (
                  <span key={f.key}><code>{f.key}</code> {f.label || ''}{f.hint ? ' — ' + f.hint : ''}</span>
                ))}
              </div>
            )}
            <label className="mo-field mo-field-wide"><span>源配置（JSON）</span>
              <textarea className="textarea mono" rows={10} spellCheck={false} value={editing.form.configText} onChange={(e: any) => setEditing({ ...editing, form: { ...editing.form, configText: e.target.value } })} />
            </label>
          </div>
        )}
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} size="lg" title="导入动漫源配置"
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setImportOpen(false)}>取消</GButton>
               <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void runImport()}><Upload size={14} /> 开始导入</GButton>
             </>}>
        <p className="text-dim">支持粘贴单个源 JSON 对象，或 {'{"sources":[...]}'} 数组格式。</p>
        <textarea className="textarea mono" rows={14} spellCheck={false} value={importText} placeholder='{"sources": [{"name":"示例源","type":"generic","base_url":"https://example.com","config":{}}]}' onChange={(e: any) => setImportText(e.target.value)} />
        <label className="mo-check-chip"><GInput type="checkbox" checked={overwrite} onChange={(e: any) => setOverwrite(e.target.checked)} /><span>同名源覆盖</span></label>
      </Modal>

      <Modal open={!!report} onClose={() => setReport(null)} size="md" title={'测试报告 · ' + (report?.name || '')}>
        {report && <TestReport data={report.data} />}
      </Modal>
    </>
  );
}

function TestReport({ data }: { data: any }) {
  const steps: any[] = data.steps || [];
  const apis: any[] = data.apis || [];
  return (
    <div className="mo-test-report">
      <div className="mo-test-verdict">
        <span className={cn('badge', data.ok ? 'badge-good' : 'badge-danger')}>{data.ok ? '测试通过' : '测试未通过'}</span>
        {data.hint && <span className="mo-test-hint">{data.hint}</span>}
      </div>
      {apis.map((row, i) => (
        <div key={i} className="mo-test-step">
          <div><strong>{row.name}</strong> <span className={row.ok ? 'ok' : 'err'}>{row.ok ? '可用' : '不可用'}</span></div>
          <div className="text-dim">{row.ok ? (row.count ?? 0) + ' 条 · ' + (row.episodes ?? 0) + ' 集' + (row.m3u8 ? ' · m3u8 直链' : ' · 需二次解析') : String(row.error || '').slice(0, 120)}</div>
        </div>
      ))}
      {steps.map((step, i) => (
        <div key={i} className="mo-test-step">
          <div><strong>{step.step}</strong>：{step.ok ? <span className="ok">成功</span> : <span className="err">失败 {String(step.error || '').slice(0, 120)}</span>}{step.count !== undefined ? ' · ' + step.count + ' 条' : ''}{step.elapsed !== undefined ? ' · ' + step.elapsed + 's' : ''}</div>
          {step.sample && step.sample.length > 0 && <div className="text-dim mono">{(step.sample.slice(0, 3)).map((s: any) => (s.name || s.episode || '') + ' ' + (s.url || '')).join('\n')}</div>}
          {step.url && <div className="text-dim mono">{step.url}</div>}
        </div>
      ))}
      {steps.length === 0 && apis.length === 0 && (
        <div className="mo-test-step">
          {data.note && <div><strong>{data.note}</strong></div>}
          <div>
            {data.keyword ? '关键字：' + data.keyword : ''}
            {data.count !== undefined ? ' · 命中 ' + data.count + ' 条' : ''}
            {data.elapsed !== undefined ? ' · ' + data.elapsed + 's' : ''}
          </div>
          {Array.isArray(data.sample) && data.sample.slice(0, 5).map((row: any, i: number) => (
            <div key={i} className="text-dim">· {row.name || row.episode || ''} {row.update_info || ''} {row.url || ''}</div>
          ))}
          {!data.keyword && !data.count && !data.note && !data.sample && <div className="text-dim">{JSON.stringify(data).slice(0, 400)}</div>}
        </div>
      )}
    </div>
  );
}
