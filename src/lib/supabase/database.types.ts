// Dihasilkan dari skema Supabase (generate_typescript_types). Regenerasi setiap skema berubah.
// Catatan: helper generik bawaan generator dan isi `Relationships` dipangkas (belum dipakai
// untuk embedded select). Regenerasi penuh bila kelak dibutuhkan.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type VerificationStatus = "unverified" | "community_assessed" | "verified" | "unresolved";
type GeometryStatus = "complete" | "incomplete" | "unresolved";

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.2";
  };
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          after_data: Json | null;
          before_data: Json | null;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: number;
          metadata: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          after_data?: Json | null;
          before_data?: Json | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: never;
          metadata?: NonNullable<Json>;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          after_data?: Json | null;
          before_data?: Json | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: never;
          metadata?: NonNullable<Json>;
        };
        Relationships: [];
      };
      geographic_change_history: {
        Row: {
          action: string;
          after_data: Json | null;
          before_data: Json | null;
          changed_by: string | null;
          created_at: string;
          entity_id: string;
          entity_type: string;
          id: number;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          after_data?: Json | null;
          before_data?: Json | null;
          changed_by?: string | null;
          created_at?: string;
          entity_id: string;
          entity_type: string;
          id?: never;
          reason?: string | null;
        };
        Update: {
          action?: string;
          after_data?: Json | null;
          before_data?: Json | null;
          changed_by?: string | null;
          created_at?: string;
          entity_id?: string;
          entity_type?: string;
          id?: never;
          reason?: string | null;
        };
        Relationships: [];
      };
      geographic_data_sources: {
        Row: {
          attribution: string | null;
          created_at: string;
          id: string;
          license: string | null;
          name: string;
          notes: string | null;
          url: string | null;
        };
        ComputedFields: never;
        Insert: {
          attribution?: string | null;
          created_at?: string;
          id?: string;
          license?: string | null;
          name: string;
          notes?: string | null;
          url?: string | null;
        };
        Update: {
          attribution?: string | null;
          created_at?: string;
          id?: string;
          license?: string | null;
          name?: string;
          notes?: string | null;
          url?: string | null;
        };
        Relationships: [];
      };
      geographic_import_batches: {
        Row: {
          completed_at: string | null;
          created_at: string;
          created_by: string | null;
          error: string | null;
          file_name: string | null;
          id: string;
          source_id: string;
          stats: NonNullable<Json>;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          error?: string | null;
          file_name?: string | null;
          id?: string;
          source_id: string;
          stats?: NonNullable<Json>;
          status?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          error?: string | null;
          file_name?: string | null;
          id?: string;
          source_id?: string;
          stats?: NonNullable<Json>;
          status?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          display_name: string | null;
          id: string;
          updated_at: string;
          username: string | null;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          display_name?: string | null;
          id: string;
          updated_at?: string;
          username?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          display_name?: string | null;
          id?: string;
          updated_at?: string;
          username?: string | null;
        };
        Relationships: [];
      };
      railway_network_connections: {
        Row: {
          created_at: string;
          from_station_id: string;
          geometry_status: GeometryStatus;
          id: string;
          line_type: string;
          source_id: string | null;
          source_reference: string | null;
          to_station_id: string;
          track_id: string | null;
          updated_at: string;
          verification_status: VerificationStatus;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          from_station_id: string;
          geometry_status?: GeometryStatus;
          id?: string;
          line_type?: string;
          source_id?: string | null;
          source_reference?: string | null;
          to_station_id: string;
          track_id?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Update: {
          created_at?: string;
          from_station_id?: string;
          geometry_status?: GeometryStatus;
          id?: string;
          line_type?: string;
          source_id?: string | null;
          source_reference?: string | null;
          to_station_id?: string;
          track_id?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Relationships: [];
      };
      railway_stations: {
        Row: {
          alt_names: string[];
          code: string | null;
          created_at: string;
          created_by: string | null;
          daop_divre: string | null;
          geom: unknown;
          id: string;
          import_batch_id: string | null;
          name: string;
          name_normalized: string | null;
          osm_element_id: number | null;
          osm_element_type: string | null;
          province: string | null;
          public_id: string;
          source_id: string | null;
          source_reference: string | null;
          status: string | null;
          updated_at: string;
          verification_status: VerificationStatus;
        };
        ComputedFields: never;
        Insert: {
          alt_names?: string[];
          code?: string | null;
          created_at?: string;
          created_by?: string | null;
          daop_divre?: string | null;
          geom?: unknown;
          id?: string;
          import_batch_id?: string | null;
          name: string;
          name_normalized?: never;
          osm_element_id?: number | null;
          osm_element_type?: string | null;
          province?: string | null;
          public_id?: string;
          source_id?: string | null;
          source_reference?: string | null;
          status?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Update: {
          alt_names?: string[];
          code?: string | null;
          created_at?: string;
          created_by?: string | null;
          daop_divre?: string | null;
          geom?: unknown;
          id?: string;
          import_batch_id?: string | null;
          name?: string;
          name_normalized?: never;
          osm_element_id?: number | null;
          osm_element_type?: string | null;
          province?: string | null;
          public_id?: string;
          source_id?: string | null;
          source_reference?: string | null;
          status?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Relationships: [];
      };
      railway_track_nodes: {
        Row: {
          created_at: string;
          geom: unknown;
          id: string;
          node_type: string;
          osm_node_id: number | null;
          source_id: string | null;
          source_reference: string | null;
          station_id: string | null;
          updated_at: string;
          verification_status: VerificationStatus;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          geom: unknown;
          id?: string;
          node_type?: string;
          osm_node_id?: number | null;
          source_id?: string | null;
          source_reference?: string | null;
          station_id?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Update: {
          created_at?: string;
          geom?: unknown;
          id?: string;
          node_type?: string;
          osm_node_id?: number | null;
          source_id?: string | null;
          source_reference?: string | null;
          station_id?: string | null;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Relationships: [];
      };
      railway_tracks: {
        Row: {
          created_at: string;
          direction: string | null;
          end_node_id: string | null;
          from_station_id: string | null;
          geom: unknown;
          geometry_status: GeometryStatus;
          id: string;
          operational_status: string | null;
          osm_way_ids: number[];
          source_id: string | null;
          source_reference: string | null;
          start_node_id: string | null;
          to_station_id: string | null;
          track_type: string;
          updated_at: string;
          verification_status: VerificationStatus;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          direction?: string | null;
          end_node_id?: string | null;
          from_station_id?: string | null;
          geom: unknown;
          geometry_status?: GeometryStatus;
          id?: string;
          operational_status?: string | null;
          osm_way_ids?: number[];
          source_id?: string | null;
          source_reference?: string | null;
          start_node_id?: string | null;
          to_station_id?: string | null;
          track_type?: string;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Update: {
          created_at?: string;
          direction?: string | null;
          end_node_id?: string | null;
          from_station_id?: string | null;
          geom?: unknown;
          geometry_status?: GeometryStatus;
          id?: string;
          operational_status?: string | null;
          osm_way_ids?: number[];
          source_id?: string | null;
          source_reference?: string | null;
          start_node_id?: string | null;
          to_station_id?: string | null;
          track_type?: string;
          updated_at?: string;
          verification_status?: VerificationStatus;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          role: Database["public"]["Enums"]["app_role"];
          updated_at: string;
          updated_by: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          role?: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          role?: Database["public"]["Enums"]["app_role"];
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      railway_connections_public: {
        Row: {
          created_at: string | null;
          from_station: string | null;
          geometry_status: GeometryStatus | null;
          id: string | null;
          line_type: string | null;
          source_reference: string | null;
          to_station: string | null;
          track_id: string | null;
          verification_status: VerificationStatus | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      railway_stations_public: {
        Row: {
          alt_names: string[] | null;
          code: string | null;
          created_at: string | null;
          daop_divre: string | null;
          id: string | null;
          latitude: number | null;
          longitude: number | null;
          name: string | null;
          osm_element_id: number | null;
          osm_element_type: string | null;
          province: string | null;
          public_id: string | null;
          source_id: string | null;
          source_reference: string | null;
          status: string | null;
          updated_at: string | null;
          verification_status: VerificationStatus | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      import_tracks: {
        Args: {
          p_batch_id?: string;
          p_commit?: boolean;
          p_rows: Json;
          p_source_id: string;
        };
        Returns: Json;
      };
      tracks_geojson: {
        Args: {
          p_max_lat: number;
          p_max_lng: number;
          p_min_lat: number;
          p_min_lng: number;
          p_tolerance?: number;
        };
        Returns: Json;
      };
      import_stations: {
        Args: {
          p_batch_id?: string;
          p_commit?: boolean;
          p_rows: Json;
          p_source_id: string;
        };
        Returns: Json;
      };
      find_possible_duplicate_stations: {
        Args: {
          p_latitude?: number;
          p_longitude?: number;
          p_name: string;
          p_radius_m?: number;
        };
        Returns: {
          distance_m: number;
          id: string;
          name: string;
          public_id: string;
          reason: string;
        }[];
      };
    };
    Enums: {
      app_role: "user" | "contributor" | "moderator" | "admin";
      geometry_status: GeometryStatus;
      verification_status: VerificationStatus;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export const Constants = {
  public: {
    Enums: {
      app_role: ["user", "contributor", "moderator", "admin"],
      geometry_status: ["complete", "incomplete", "unresolved"],
      verification_status: ["unverified", "community_assessed", "verified", "unresolved"],
    },
  },
} as const;
