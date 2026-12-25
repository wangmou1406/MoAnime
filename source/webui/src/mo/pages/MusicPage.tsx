import { GButton, GInput, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import { Check, Download, FileText, Headphones, ListPlus, LoaderCircle, Music2, Play, RefreshCw, Search, Trash2 } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { useMo } from '../store';
import { useAudio, trackFromLocal, trackFromSong } from '../Audio';
import { api } from '../api';
import type { Song } from '../types';
import { cn } from '../../lib/format';
import { LyricPicker, type LyricCandidate, type LyricPickerTarget } from '../LyricPicker';

function sizeText(n?: number) { const v = Number(n || 0); if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(1) + ' MB'; if (v >= 1024) return (v / 1024).toFixed(0) + ' KB'; return v + ' B'; }
function durText(s?: number) { const raw = Number(s || 0); if (!raw) return ''; const n = raw > 10000 ? Math.round(raw / 1000) : Math.floor(raw); return Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0'); }
const MSTATUS: Record<string, string> = { queued: '排队', running: '下载中', completed: '已完成', failed: '失败', canceled: '已取消' };

export function MusicPage() {
  const { musicLibrary, musicTasks, loadMusicLibrary, loadMusicTasks, toast } = useMo();
  const audio = useAudio();
  const [keyword, setKeyword] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [downloading, setDownloading] = useState<string>('');
  const [lyricTarget, setLyricTarget] = useState<LyricPickerTarget | null>(null);
  const [lyricChoices, setLyricChoices] = useState<Record<string, string>>({});

  useEffect(() => { void loadMusicTasks(); void loadMusicLibrary(); }, [loadMusicTasks, loadMusicLibrary]);

  const localTracks = useMemo(() => (musicLibrary?.items || []).map(trackFromLocal), [musicLibrary]);

  const search = async () => {
    const kw = keyword.trim();
    if (!kw) { toast('先输入歌名或歌手', undefined, 'warning'); return; }
    setSearching(true);
    const res = await api<{ songs: Song[] }>('/api/music/search', 'POST', { keyword: kw, limit: 20 });
    setSearching(false); setSearched(true);
    if (!res.ok) { toast('搜索失败', res.error, 'danger'); return; }
    setSongs(res.data?.songs || []);
  };

  const playSong = (song: Song, index: number) => {
    const track = trackFromSong(song);
    if (audio.current && audio.current.id === track.id) { audio.toggle(); return; }
    audio.playList(songs.map(trackFromSong), index);
  };

  const download = async (song: Song, lyricCandidateId?: string): Promise<boolean> => {
    const sid = String(song.song_id);
    const chosen = lyricCandidateId || lyricChoices[sid] || '';
    setDownloading(sid);
    const payload: any = { song };
    if (chosen) payload.lyric_candidate_id = chosen;
    const res = await api<any>('/api/music/download', 'POST', payload);
    setDownloading('');
    if (!res.ok) { toast('入队失败', res.error, 'danger'); return false; }
    toast('已加入下载', song.name + (song.artist ? ' · ' + song.artist : '') + (chosen ? ' · 使用所选歌词版本' : ''));
    await loadMusicTasks();
    return true;
  };

  const applyLyric = async (candidate: LyricCandidate, action: 'save' | 'download' | 'remember'): Promise<boolean> => {
    const t = lyricTarget;
    if (!t) return false;
    const versionText = candidate.version && candidate.version !== '原版/其他' ? ' · ' + candidate.version : '';
    if (t.mode === 'local') {
      if (action !== 'save' || !t.path) return false;
      const res = await api<any>('/api/music/lyrics/download', 'POST', { path: t.path, candidate_id: candidate.id });
      if (!res.ok) { toast('歌词写入失败', res.error, 'danger'); return false; }
      toast('歌词已更新', candidate.source_label + ' · ' + candidate.kind_label + versionText);
      await loadMusicLibrary();
      return true;
    }
    const sid = t.songId || '';
    if (action === 'remember') {
      setLyricChoices((prev) => ({ ...prev, [sid]: candidate.id }));
      toast('已选择歌词版本', '下载歌曲时将使用：' + candidate.source_label + ' · ' + candidate.kind_label + versionText);
      return true;
    }
    if (action === 'download') {
      const song = songs.find((item) => String(item.song_id) === sid);
      if (!song) { toast('找不到歌曲', undefined, 'danger'); return false; }
      setLyricChoices((prev) => ({ ...prev, [sid]: candidate.id }));
      return await download(song, candidate.id);
    }
    return false;
  };

  const clearTasks = async () => {
    const res = await api('/api/music/tasks/clear', 'POST', {});
    if (!res.ok) { toast('清空失败', res.error, 'danger'); return; }
    toast('已清空完成的任务'); await loadMusicTasks();
  };

  const playLocal = (index: number) => {
    const track = localTracks[index];
    if (!track) return;
    if (audio.current && audio.current.id === track.id) { audio.toggle(); return; }
    audio.playList(localTracks, index);
  };
  const queueAll = () => {
    if (!localTracks.length) { toast('本地还没有音乐', undefined, 'warning'); return; }
    audio.enqueue(localTracks);
    toast('已加入播放队列', localTracks.length + ' 首');
  };

  return (
    <>
      <PageHeader kicker="媒体" title="音乐" description="在线搜索与试听、下载歌曲；本地音乐与播放队列常驻底部播放条"
        actions={<>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => { void loadMusicLibrary(); toast('已刷新本地音乐', undefined, 'info'); }}><RefreshCw size={15} /> 刷新本地</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={queueAll}><ListPlus size={15} /> 本地全部入队</GButton>
        </>} />

      <GlassPanel className="panel mo-music-search">
        <form className="mo-search-form" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <div className="mo-search-input"><Search size={18} /><GInput value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索歌曲、歌手…" aria-label="搜索音乐" /></div>
          <GButton type="submit" className="btn btn-primary btn-md" disabled={searching}>{searching ? <LoaderCircle size={16} className="spin" /> : <Search size={16} />} 搜索</GButton>
        </form>
        {searched && !searching && (
          <div className="mo-music-results">
            {songs.length === 0 && <div className="mo-empty-line">没有搜到「{keyword}」的歌曲。</div>}
            {songs.map((song, i) => {
              const isCurrent = audio.current?.id === trackFromSong(song).id;
              return (
                <div key={song.song_id || i} className={cn('mo-song-row', isCurrent && 'is-current')}>
                  <GButton type="button" className="mo-song-play" onClick={() => playSong(song, i)} aria-label={'播放 ' + song.name}>
                    {isCurrent && audio.playing ? <Music2 size={16} /> : <Play size={16} />}
                  </GButton>
                  <span className="mo-song-title"><strong>{song.name}</strong><small>{song.artist || '未知歌手'}{song.album ? ' · ' + song.album : ''}</small></span>
                  {song.duration ? <span className="text-dim">{durText(song.duration)}</span> : null}
                  <GButton type="button" className={cn('btn btn-secondary btn-sm', lyricChoices[String(song.song_id)] && 'is-active')}
                    onClick={() => setLyricTarget({ key: 'online:' + song.song_id, mode: 'online', name: song.name, artist: song.artist, album: song.album, duration: song.duration, songId: String(song.song_id) })}
                    aria-label={'选择歌词版本 · ' + song.name} title={lyricChoices[String(song.song_id)] ? '已选歌词版本，可在下载时使用' : '预览并选择歌词版本'}>
                    <FileText size={14} /> 歌词{lyricChoices[String(song.song_id)] && <Check size={12} />}
                  </GButton>
                  <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => playSong(song, i)}><Headphones size={14} /> 试听</GButton>
                  <GButton type="button" className="btn btn-primary btn-sm" disabled={downloading === String(song.song_id)} onClick={() => void download(song)}><Download size={14} /> 下载</GButton>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>

      <div className="mo-music-grid">
        <GlassPanel className="panel mo-music-card">
          <div className="panel-head"><div><div className="panel-title">本地音乐</div><div className="panel-sub">{musicLibrary?.root || '音乐目录'} · {musicLibrary?.total ?? 0} 首</div></div></div>
          {localTracks.length === 0 && <div className="mo-empty-line">还没有本地音乐。搜索后点击「下载」保存到音乐目录。</div>}
          <div className="mo-local-list">
            {localTracks.map((track, i) => {
              const item = musicLibrary?.items[i];
              const isCurrent = audio.current?.id === track.id;
              return (
                <div key={track.id} className={cn('mo-local-row', isCurrent && 'is-current')}>
                  <GButton type="button" className="mo-local-play" onClick={() => playLocal(i)} aria-label={'播放 ' + track.name}>
                    <span className="mo-local-cover">{item?.cover ? <img src={item.cover} alt="" /> : <Music2 size={16} />}</span>
                    <span className="mo-local-main"><strong>{track.name}</strong><small>{track.artist || '未知歌手'}</small></span>
                    {item?.has_lyric && <span className="badge badge-good">歌词</span>}
                    <span className="text-dim">{sizeText(item?.size)}</span>
                    {isCurrent && audio.playing ? <Music2 size={15} /> : <Play size={15} />}
                  </GButton>
                  {item && (
                    <GButton type="button" className="btn btn-secondary btn-sm mo-lyric-btn"
                      onClick={() => setLyricTarget({ key: 'local:' + item.path, mode: 'local', name: item.name, artist: item.artist === '未知歌手' ? '' : item.artist, path: item.path })}
                      aria-label={(item.has_lyric ? '更换歌词' : '下载歌词') + ' · ' + item.name}>
                      <FileText size={14} /> {item.has_lyric ? '更换歌词' : '下载歌词'}
                    </GButton>
                  )}
                </div>
              );
            })}
          </div>
        </GlassPanel>

        <GlassPanel className="panel mo-music-card">
          <div className="panel-head"><div><div className="panel-title">音乐下载任务</div><div className="panel-sub">{musicTasks.length} 条</div></div>
            <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void clearTasks()}><Trash2 size={14} /> 清空已完成</GButton></div>
          {musicTasks.length === 0 && <div className="mo-empty-line">还没有音乐下载任务。</div>}
          <div className="mo-music-tasks">
            {musicTasks.map((t) => (
              <div key={t.id} className="mo-music-task">
                <span className="mo-music-task-main"><strong>{t.name || '未知歌曲'}</strong><small>{t.artist || ''} · {t.message || ''}</small></span>
                <span className={'badge badge-' + (t.status === 'completed' ? 'good' : t.status === 'failed' ? 'danger' : t.status === 'running' ? 'info' : 'neutral')}>{MSTATUS[t.status] || t.status}</span>
                {t.progress != null && <span className="text-dim">{Math.round(Number(t.progress))}%</span>}
              </div>
            ))}
          </div>
        </GlassPanel>
      </div>
      <LyricPicker target={lyricTarget} onClose={() => setLyricTarget(null)} onApply={applyLyric} />
    </>
  );
}
