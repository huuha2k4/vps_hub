--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (82f091e)
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS "public";


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: agent_registration_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_registration_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    server_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_registration_tokens_check CHECK ((expires_at > created_at))
);


--
-- Name: agent_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    server_id uuid NOT NULL,
    agent_id uuid,
    requested_by uuid NOT NULL,
    action character varying(100) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    result jsonb,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    error_message text,
    exit_code integer,
    idempotency_key character varying(255) DEFAULT (gen_random_uuid())::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 1 NOT NULL,
    timeout_seconds integer DEFAULT 60 NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_tasks_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT agent_tasks_max_attempts_check CHECK (((max_attempts >= 1) AND (max_attempts <= 10))),
    CONSTRAINT agent_tasks_payload_check CHECK ((jsonb_typeof(payload) = 'object'::text)),
    CONSTRAINT agent_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'RUNNING'::character varying, 'SUCCESS'::character varying, 'FAILED'::character varying, 'TIMEOUT'::character varying, 'CANCELLED'::character varying, 'UNKNOWN'::character varying])::text[]))),
    CONSTRAINT agent_tasks_timeout_seconds_check CHECK (((timeout_seconds >= 1) AND (timeout_seconds <= 7200)))
);


--
-- Name: agents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    server_id uuid NOT NULL,
    token_hash text NOT NULL,
    version character varying(50) DEFAULT '0.1.0'::character varying NOT NULL,
    capabilities jsonb DEFAULT '{}'::jsonb NOT NULL,
    poll_interval integer DEFAULT 60 NOT NULL,
    status character varying(20) DEFAULT 'ACTIVE'::character varying NOT NULL,
    installed_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone,
    revoked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agents_capabilities_check CHECK ((jsonb_typeof(capabilities) = 'object'::text)),
    CONSTRAINT agents_poll_interval_check CHECK (((poll_interval >= 1) AND (poll_interval <= 3600))),
    CONSTRAINT agents_status_check CHECK (((status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'DISABLED'::character varying, 'REVOKED'::character varying])::text[])))
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    server_id uuid,
    task_id uuid,
    actor_type character varying(20) DEFAULT 'USER'::character varying NOT NULL,
    action character varying(100) NOT NULL,
    resource_type character varying(100),
    resource_id character varying(255),
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    ip_address inet,
    user_agent text,
    status character varying(20) DEFAULT 'SUCCESS'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_logs_actor_type_check CHECK (((actor_type)::text = ANY ((ARRAY['USER'::character varying, 'AGENT'::character varying, 'SYSTEM'::character varying])::text[]))),
    CONSTRAINT audit_logs_status_check CHECK (((status)::text = ANY ((ARRAY['SUCCESS'::character varying, 'FAILED'::character varying, 'DENIED'::character varying])::text[])))
);


--
-- Name: refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refresh_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    device_name character varying(255),
    ip_address inet,
    user_agent text,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT refresh_tokens_check CHECK ((expires_at > created_at))
);


--
-- Name: server_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.server_metrics (
    server_id uuid NOT NULL,
    cpu_usage double precision DEFAULT 0 NOT NULL,
    load_1m double precision DEFAULT 0 NOT NULL,
    load_5m double precision DEFAULT 0 NOT NULL,
    load_15m double precision DEFAULT 0 NOT NULL,
    ram_used_bytes bigint DEFAULT 0 NOT NULL,
    ram_total_bytes bigint DEFAULT 0 NOT NULL,
    swap_used_bytes bigint DEFAULT 0 NOT NULL,
    swap_total_bytes bigint DEFAULT 0 NOT NULL,
    disk_used_bytes bigint DEFAULT 0 NOT NULL,
    disk_total_bytes bigint DEFAULT 0 NOT NULL,
    network_rx_bytes bigint DEFAULT 0 NOT NULL,
    network_tx_bytes bigint DEFAULT 0 NOT NULL,
    network_rx_speed bigint DEFAULT 0 NOT NULL,
    network_tx_speed bigint DEFAULT 0 NOT NULL,
    uptime_seconds bigint DEFAULT 0 NOT NULL,
    process_count integer DEFAULT 0 NOT NULL,
    extra_metrics jsonb DEFAULT '{}'::jsonb NOT NULL,
    collected_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT server_metrics_check CHECK (((ram_used_bytes >= 0) AND (ram_used_bytes <= ram_total_bytes))),
    CONSTRAINT server_metrics_check1 CHECK (((swap_used_bytes >= 0) AND (swap_used_bytes <= swap_total_bytes))),
    CONSTRAINT server_metrics_check2 CHECK (((disk_used_bytes >= 0) AND (disk_used_bytes <= disk_total_bytes))),
    CONSTRAINT server_metrics_cpu_usage_check CHECK (((cpu_usage >= (0)::double precision) AND (cpu_usage <= (100)::double precision))),
    CONSTRAINT server_metrics_extra_metrics_check CHECK ((jsonb_typeof(extra_metrics) = 'object'::text)),
    CONSTRAINT server_metrics_load_15m_check CHECK ((load_15m >= (0)::double precision)),
    CONSTRAINT server_metrics_load_1m_check CHECK ((load_1m >= (0)::double precision)),
    CONSTRAINT server_metrics_load_5m_check CHECK ((load_5m >= (0)::double precision)),
    CONSTRAINT server_metrics_network_rx_bytes_check CHECK ((network_rx_bytes >= 0)),
    CONSTRAINT server_metrics_network_rx_speed_check CHECK ((network_rx_speed >= 0)),
    CONSTRAINT server_metrics_network_tx_bytes_check CHECK ((network_tx_bytes >= 0)),
    CONSTRAINT server_metrics_network_tx_speed_check CHECK ((network_tx_speed >= 0)),
    CONSTRAINT server_metrics_process_count_check CHECK ((process_count >= 0)),
    CONSTRAINT server_metrics_uptime_seconds_check CHECK ((uptime_seconds >= 0))
);


--
-- Name: servers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.servers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    provider character varying(100),
    public_ip inet,
    hostname character varying(255),
    os_name character varying(100),
    os_version character varying(100),
    architecture character varying(50),
    kernel_version character varying(100),
    cpu_model character varying(255),
    cpu_cores integer,
    total_ram_bytes bigint,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT servers_cpu_cores_check CHECK ((cpu_cores > 0)),
    CONSTRAINT servers_status_check CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'ONLINE'::character varying, 'OFFLINE'::character varying, 'DISABLED'::character varying])::text[]))),
    CONSTRAINT servers_total_ram_bytes_check CHECK ((total_ram_bytes >= 0))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(255) NOT NULL,
    username character varying(100) NOT NULL,
    password_hash text NOT NULL,
    full_name character varying(255),
    avatar_url text,
    role character varying(20) DEFAULT 'USER'::character varying NOT NULL,
    status character varying(20) DEFAULT 'ACTIVE'::character varying NOT NULL,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_role_check CHECK (((role)::text = ANY ((ARRAY['ADMIN'::character varying, 'USER'::character varying])::text[]))),
    CONSTRAINT users_status_check CHECK (((status)::text = ANY ((ARRAY['ACTIVE'::character varying, 'LOCKED'::character varying])::text[])))
);


--
-- Name: agent_registration_tokens agent_registration_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registration_tokens
    ADD CONSTRAINT agent_registration_tokens_pkey PRIMARY KEY (id);


--
-- Name: agent_registration_tokens agent_registration_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registration_tokens
    ADD CONSTRAINT agent_registration_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: agent_tasks agent_tasks_id_server_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_id_server_id_key UNIQUE (id, server_id);


--
-- Name: agent_tasks agent_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_pkey PRIMARY KEY (id);


--
-- Name: agent_tasks agent_tasks_server_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_server_id_idempotency_key_key UNIQUE (server_id, idempotency_key);


--
-- Name: agents agents_id_server_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT agents_id_server_id_key UNIQUE (id, server_id);


--
-- Name: agents agents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT agents_pkey PRIMARY KEY (id);


--
-- Name: agents agents_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT agents_token_hash_key UNIQUE (token_hash);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: refresh_tokens refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_pkey PRIMARY KEY (id);


--
-- Name: refresh_tokens refresh_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: server_metrics server_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.server_metrics
    ADD CONSTRAINT server_metrics_pkey PRIMARY KEY (server_id);


--
-- Name: servers servers_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT servers_id_user_id_key UNIQUE (id, user_id);


--
-- Name: servers servers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT servers_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: idx_agent_tasks_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_agent_id ON public.agent_tasks USING btree (agent_id);


--
-- Name: idx_agent_tasks_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_created_at ON public.agent_tasks USING btree (created_at DESC);


--
-- Name: idx_agent_tasks_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_pending ON public.agent_tasks USING btree (server_id, priority DESC, created_at) WHERE ((status)::text = 'PENDING'::text);


--
-- Name: idx_agent_tasks_requested_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_requested_by ON public.agent_tasks USING btree (requested_by);


--
-- Name: idx_agent_tasks_running_lease; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_running_lease ON public.agent_tasks USING btree (lease_expires_at) WHERE ((status)::text = 'RUNNING'::text);


--
-- Name: idx_agent_tasks_server_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_server_id ON public.agent_tasks USING btree (server_id);


--
-- Name: idx_agent_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agent_tasks_status ON public.agent_tasks USING btree (status);


--
-- Name: idx_agents_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agents_last_seen ON public.agents USING btree (last_seen_at);


--
-- Name: idx_agents_server_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agents_server_id ON public.agents USING btree (server_id);


--
-- Name: idx_audit_logs_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_action ON public.audit_logs USING btree (action);


--
-- Name: idx_audit_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_created_at ON public.audit_logs USING btree (created_at DESC);


--
-- Name: idx_audit_logs_server_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_server_id ON public.audit_logs USING btree (server_id);


--
-- Name: idx_audit_logs_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_task_id ON public.audit_logs USING btree (task_id);


--
-- Name: idx_audit_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_user_id ON public.audit_logs USING btree (user_id);


--
-- Name: idx_refresh_tokens_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refresh_tokens_expires_at ON public.refresh_tokens USING btree (expires_at);


--
-- Name: idx_refresh_tokens_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refresh_tokens_user_id ON public.refresh_tokens USING btree (user_id);


--
-- Name: idx_registration_tokens_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_registration_tokens_expires_at ON public.agent_registration_tokens USING btree (expires_at);


--
-- Name: idx_registration_tokens_server_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_registration_tokens_server_id ON public.agent_registration_tokens USING btree (server_id);


--
-- Name: idx_servers_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_servers_last_seen ON public.servers USING btree (last_seen_at);


--
-- Name: idx_servers_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_servers_status ON public.servers USING btree (status);


--
-- Name: idx_servers_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_servers_user_id ON public.servers USING btree (user_id);


--
-- Name: uq_agents_current_server; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_agents_current_server ON public.agents USING btree (server_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_users_email ON public.users USING btree (lower((email)::text));


--
-- Name: uq_users_username; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_users_username ON public.users USING btree (lower((username)::text));


--
-- Name: agent_tasks trg_agent_tasks_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_agent_tasks_updated_at BEFORE UPDATE ON public.agent_tasks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: agents trg_agents_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_agents_updated_at BEFORE UPDATE ON public.agents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: servers trg_servers_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_servers_updated_at BEFORE UPDATE ON public.servers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: users trg_users_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: agent_registration_tokens agent_registration_tokens_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_registration_tokens
    ADD CONSTRAINT agent_registration_tokens_server_id_fkey FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;


--
-- Name: agent_tasks agent_tasks_agent_id_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_agent_id_server_id_fkey FOREIGN KEY (agent_id, server_id) REFERENCES public.agents(id, server_id) ON DELETE RESTRICT;


--
-- Name: agent_tasks agent_tasks_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: agent_tasks agent_tasks_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_server_id_fkey FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE RESTRICT;


--
-- Name: agent_tasks agent_tasks_server_id_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_tasks
    ADD CONSTRAINT agent_tasks_server_id_requested_by_fkey FOREIGN KEY (server_id, requested_by) REFERENCES public.servers(id, user_id) ON DELETE RESTRICT;


--
-- Name: agents agents_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agents
    ADD CONSTRAINT agents_server_id_fkey FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE RESTRICT;


--
-- Name: audit_logs audit_logs_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_server_id_fkey FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE SET NULL;


--
-- Name: audit_logs audit_logs_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.agent_tasks(id) ON DELETE SET NULL;


--
-- Name: audit_logs audit_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: refresh_tokens refresh_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: server_metrics server_metrics_server_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.server_metrics
    ADD CONSTRAINT server_metrics_server_id_fkey FOREIGN KEY (server_id) REFERENCES public.servers(id) ON DELETE CASCADE;


--
-- Name: servers servers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.servers
    ADD CONSTRAINT servers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

RESET search_path;
