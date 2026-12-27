-- =============================================================================
-- NewTab — Esquema de sincronización completa con Supabase (Chrome <-> Android)
-- =============================================================================
-- Instrucciones:
--   1. Abre tu proyecto en Supabase -> SQL Editor.
--   2. Pega y ejecuta este script completo.
--   3. En Authentication -> Providers, asegúrate de tener Email habilitado.
--   4. Copia tu Project URL y Anon Key en el panel de Sincronización de NewTab.
-- =============================================================================

-- 1. Entidades normalizadas con payload JSONB completo (sin pérdida de campos)
-- Tipos de entidad soportados (extensible para Android/futuro):
--   note, note_folder, tag, workspace, notebook, task,
--   saved_page, saved_page_folder, saved_tab_group, citation,
--   flashcard_review, pomodoro_session, workspace_time_session,
--   notebook_time_session, task_note_link, inbox_read_state
create table if not exists public.sync_entities (
  user_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at bigint not null,
  deleted_at bigint,
  device_id text not null,
  version integer not null default 1,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, entity_type, entity_id)
);

create index if not exists idx_sync_entities_user_updated
  on public.sync_entities (user_id, updated_at desc);

create index if not exists idx_sync_entities_user_type
  on public.sync_entities (user_id, entity_type);

-- 2. Configuraciones y estados persistentes clave-valor
-- Claves soportadas:
--   misNotas, misNotasPendingRecoveryV1, dashboardWidgetOrder,
--   dashboardWidgetCollapsed, dashboardWidgetPinned, notebookLayoutPrefsV1,
--   agendaWidgetViewV1, weatherCity, spotifySelectedPlaylistId,
--   spotifyPinnedPlaylistIds, spotifyLyricsVisible,
--   studyFlashcardWidgetStateV1, pomodoroState, workspaceTimeTotalsV1,
--   canvasTaskCompletedIds, canvasTaskDismissedIds, canvasTaskSnapshot
create table if not exists public.sync_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  state_key text not null,
  value jsonb not null default 'null'::jsonb,
  updated_at bigint not null,
  device_id text not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, state_key)
);

create index if not exists idx_sync_states_user_updated
  on public.sync_states (user_id, updated_at desc);

-- 3. Metadatos de archivos adjuntos e imágenes embebidas (binarios en Storage)
create table if not exists public.sync_attachments (
  user_id uuid not null references auth.users(id) on delete cascade,
  attachment_id text not null,
  name text not null,
  mime_type text not null default 'application/octet-stream',
  size bigint not null default 0,
  storage_path text not null,
  sha256 text,
  added_at bigint,
  updated_at bigint not null,
  deleted_at bigint,
  device_id text not null default '',
  server_updated_at timestamptz not null default now(),
  primary key (user_id, attachment_id)
);

create index if not exists idx_sync_attachments_user_updated
  on public.sync_attachments (user_id, updated_at desc);

-- 4. Registro opcional de dispositivos conectados (diagnóstico multiplataforma)
create table if not exists public.sync_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  platform text not null default 'chrome',
  label text,
  last_sync_at bigint not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

-- Trigger para mantener server_updated_at actualizado en el servidor
create or replace function public.newtab_touch_server_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.server_updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_sync_entities_touch on public.sync_entities;
create trigger trg_sync_entities_touch
  before insert or update on public.sync_entities
  for each row execute function public.newtab_touch_server_updated_at();

drop trigger if exists trg_sync_states_touch on public.sync_states;
create trigger trg_sync_states_touch
  before insert or update on public.sync_states
  for each row execute function public.newtab_touch_server_updated_at();

drop trigger if exists trg_sync_attachments_touch on public.sync_attachments;
create trigger trg_sync_attachments_touch
  before insert or update on public.sync_attachments
  for each row execute function public.newtab_touch_server_updated_at();

-- =============================================================================
-- Row Level Security (RLS): aislamiento estricto por usuario (auth.uid())
-- =============================================================================
alter table public.sync_entities enable row level security;
alter table public.sync_states enable row level security;
alter table public.sync_attachments enable row level security;
alter table public.sync_devices enable row level security;

drop policy if exists "sync_entities_own_all" on public.sync_entities;
create policy "sync_entities_own_all"
  on public.sync_entities
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "sync_states_own_all" on public.sync_states;
create policy "sync_states_own_all"
  on public.sync_states
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "sync_attachments_own_all" on public.sync_attachments;
create policy "sync_attachments_own_all"
  on public.sync_attachments
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "sync_devices_own_all" on public.sync_devices;
create policy "sync_devices_own_all"
  on public.sync_devices
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- =============================================================================
-- Supabase Storage Bucket privado para archivos adjuntos e imágenes de notas
-- Ruta obligatoria por objeto: <auth.uid()>/<attachment_id>
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('newtab-attachments', 'newtab-attachments', false, 52428800)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit;

drop policy if exists "newtab_attachments_select_own" on storage.objects;
create policy "newtab_attachments_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'newtab-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "newtab_attachments_insert_own" on storage.objects;
create policy "newtab_attachments_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'newtab-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "newtab_attachments_update_own" on storage.objects;
create policy "newtab_attachments_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'newtab-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'newtab-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "newtab_attachments_delete_own" on storage.objects;
create policy "newtab_attachments_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'newtab-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
