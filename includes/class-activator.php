<?php
/**
 * Activation, deactivation, and schema setup.
 *
 * @package Storyboards
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class Storyboards_Activator {

	/**
	 * Run on plugin activation.
	 */
	public static function activate(): void {
		self::create_tables();
		self::add_capabilities();
		update_option( 'storyboards_db_version', STORYBOARDS_DB_VERSION );

		// Ensure rewrite rules are registered then flushed.
		Storyboards_CPT::register();
		Storyboards_Rewrite::register_rewrites();
		flush_rewrite_rules();
		update_option( 'storyboards_rewrite_version', Storyboards_Rewrite::REWRITE_VERSION, false );
	}

	/**
	 * Run on plugin deactivation.
	 */
	public static function deactivate(): void {
		flush_rewrite_rules();
	}

	/**
	 * Create custom database tables.
	 */
	public static function create_tables(): void {
		global $wpdb;

		$charset_collate = $wpdb->get_charset_collate();
		$scenes          = self::scenes_table();
		$audio           = self::audio_table();

		$scenes_sql = "CREATE TABLE {$scenes} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			storyboard_id bigint(20) unsigned NOT NULL,
			sort_order int(11) NOT NULL DEFAULT 0,
			role varchar(20) NOT NULL DEFAULT 'a_roll',
			color varchar(20) NOT NULL DEFAULT '',
			title varchar(255) NOT NULL DEFAULT '',
			description longtext NOT NULL,
			script longtext NOT NULL,
			duration_sec decimal(8,1) NOT NULL DEFAULT 3,
			duration_auto tinyint(1) NOT NULL DEFAULT 1,
			start_sec decimal(8,1) DEFAULT NULL,
			image_id bigint(20) unsigned DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			KEY storyboard_id (storyboard_id),
			KEY storyboard_sort (storyboard_id, sort_order)
		) {$charset_collate};";

		$audio_sql = "CREATE TABLE {$audio} (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			storyboard_id bigint(20) unsigned NOT NULL,
			track tinyint(3) unsigned NOT NULL DEFAULT 1,
			title varchar(255) NOT NULL DEFAULT '',
			start_sec decimal(8,1) NOT NULL DEFAULT 0,
			duration_sec decimal(8,1) NOT NULL DEFAULT 1,
			trim_start_sec decimal(8,1) NOT NULL DEFAULT 0,
			source_duration_sec decimal(8,1) NOT NULL DEFAULT 0,
			attachment_id bigint(20) unsigned DEFAULT NULL,
			created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY  (id),
			KEY storyboard_id (storyboard_id),
			KEY storyboard_start (storyboard_id, start_sec),
			KEY storyboard_track (storyboard_id, track, start_sec)
		) {$charset_collate};";

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		dbDelta( $scenes_sql );
		dbDelta( $audio_sql );
	}

	/**
	 * Grant manage_storyboards to administrators.
	 */
	public static function add_capabilities(): void {
		$role = get_role( 'administrator' );
		if ( $role ) {
			$role->add_cap( 'manage_storyboards' );
		}
	}

	/**
	 * Scenes table name with prefix.
	 */
	public static function scenes_table(): string {
		global $wpdb;
		return $wpdb->prefix . 'storyboard_scenes';
	}

	/**
	 * Audio clips table name with prefix.
	 */
	public static function audio_table(): string {
		global $wpdb;
		return $wpdb->prefix . 'storyboard_audio';
	}

	/**
	 * v4: fractional seconds, free A-roll positions, unplaced scenes, audio trim.
	 */
	private static function migrate_to_v4(): void {
		global $wpdb;

		$scenes = self::scenes_table();
		$audio  = self::audio_table();

		// start_sec must be NULL-able (NULL = not placed on the timeline).
		$wpdb->query( "ALTER TABLE {$scenes} MODIFY start_sec decimal(8,1) NULL DEFAULT NULL" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		// Legacy A-roll layout: packed back to back in sort order. Freeze it into start_sec.
		$board_ids = $wpdb->get_col( "SELECT DISTINCT storyboard_id FROM {$scenes} WHERE role = 'a_roll'" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		foreach ( (array) $board_ids as $board_id ) {
			$rows = $wpdb->get_results( // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				$wpdb->prepare(
					"SELECT id, duration_sec FROM {$scenes} WHERE storyboard_id = %d AND role = 'a_roll' ORDER BY sort_order ASC, id ASC",
					(int) $board_id
				)
			);
			$cursor = 0.0;
			foreach ( (array) $rows as $row ) {
				$wpdb->update( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
					$scenes,
					array( 'start_sec' => $cursor ),
					array( 'id' => (int) $row->id ),
					array( '%f' ),
					array( '%d' )
				);
				$cursor += (float) $row->duration_sec;
			}
		}

		// Rows that ended up without a start stay placed at 0.
		$wpdb->query( "UPDATE {$scenes} SET start_sec = 0 WHERE start_sec IS NULL" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		// Audio: the recorded file length is the legacy clip length.
		$wpdb->query( "UPDATE {$audio} SET source_duration_sec = duration_sec WHERE source_duration_sec = 0" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	/**
	 * v5: durations follow the script length. Recalculate every scripted scene once,
	 * then push placed A/B clips back so a lane never overlaps.
	 */
	private static function migrate_to_v5(): void {
		global $wpdb;

		$scenes = self::scenes_table();
		$rows   = $wpdb->get_results( "SELECT id, script FROM {$scenes}" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		foreach ( (array) $rows as $row ) {
			$words = preg_split( '/\s+/u', trim( (string) $row->script ), -1, PREG_SPLIT_NO_EMPTY );
			if ( empty( $words ) ) {
				continue;
			}
			// Same pace as SPEAK_WORDS_PER_SEC in assets/js/app.js.
			$duration = min( 600.0, max( 0.2, round( count( $words ) / 3.2 * 5 ) / 5 ) );
			$wpdb->update( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				$scenes,
				array(
					'duration_sec'  => $duration,
					'duration_auto' => 1,
				),
				array( 'id' => (int) $row->id ),
				array( '%f', '%d' ),
				array( '%d' )
			);
		}

		$placed = $wpdb->get_results( "SELECT id, storyboard_id, role, start_sec, duration_sec FROM {$scenes} WHERE start_sec IS NOT NULL AND role IN ('a_roll','b_roll') ORDER BY storyboard_id ASC, role ASC, start_sec ASC, id ASC" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		$lane   = '';
		$cursor = 0.0;
		foreach ( (array) $placed as $row ) {
			$key = $row->storyboard_id . ':' . $row->role;
			if ( $key !== $lane ) {
				$lane   = $key;
				$cursor = 0.0;
			}
			$start = (float) $row->start_sec;
			if ( $start < $cursor ) {
				$start = $cursor;
				$wpdb->update( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
					$scenes,
					array( 'start_sec' => $start ),
					array( 'id' => (int) $row->id ),
					array( '%f' ),
					array( '%d' )
				);
			}
			$cursor = round( $start + (float) $row->duration_sec, 1 );
		}
	}

	/**
	 * Maybe upgrade schema on version bump.
	 */
	public static function maybe_upgrade(): void {
		$current = (string) get_option( 'storyboards_db_version', '0' );
		if ( version_compare( $current, STORYBOARDS_DB_VERSION, '<' ) ) {
			self::create_tables();
			if ( version_compare( $current, '4', '<' ) ) {
				self::migrate_to_v4();
			}
			// A fresh install ('0') has no rows, so this is a no-op there.
			if ( version_compare( $current, '5', '<' ) ) {
				self::migrate_to_v5();
			}
			// v7: the orange scene color became pink.
			if ( version_compare( $current, '7', '<' ) ) {
				global $wpdb;
				$scenes = self::scenes_table();
				$wpdb->query( "UPDATE {$scenes} SET color = 'pink' WHERE color = 'orange'" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			}
			self::add_capabilities();
			update_option( 'storyboards_db_version', STORYBOARDS_DB_VERSION );
		}
	}
}
