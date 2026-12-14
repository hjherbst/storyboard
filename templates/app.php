<?php
/**
 * Storyboards frontend app — inherits active theme styles.
 *
 * @package Storyboards
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$rest_url  = esc_url_raw( rest_url( 'storyboards/v1' ) );
$nonce     = wp_create_nonce( 'wp_rest' );
$asset_ver = STORYBOARDS_VERSION;

$i18n = array(
	'appTitle'                   => __( 'Storyboards', 'storyboards' ),
	'newBoard'                   => __( 'New board', 'storyboards' ),
	'boardTitle'                 => __( 'Board title', 'storyboards' ),
	'aspectRatio'                => __( 'Aspect ratio', 'storyboards' ),
	'create'                     => __( 'Create', 'storyboards' ),
	'cancel'                     => __( 'Cancel', 'storyboards' ),
	'close'                      => __( 'Close', 'storyboards' ),
	'save'                       => __( 'Save', 'storyboards' ),
	'delete'                     => __( 'Delete', 'storyboards' ),
	'confirmDeleteBoardTitle'    => __( 'Delete storyboard?', 'storyboards' ),
	'confirmDeleteBoardBody'     => __( 'This permanently deletes the board and every scene, photo, and script. This cannot be undone.', 'storyboards' ),
	'confirmDeleteBoardScenes'   => __( '%d scenes will be removed.', 'storyboards' ),
	'confirmDeleteBoardOneScene' => __( '1 scene will be removed.', 'storyboards' ),
	'confirmDeleteCodeLabel'     => __( 'Type this code to confirm', 'storyboards' ),
	'confirmDeleteCodeMismatch'  => __( 'Code does not match.', 'storyboards' ),
	'deleteForever'              => __( 'Delete forever', 'storyboards' ),
	'confirmDeleteScene'         => __( 'Delete this scene?', 'storyboards' ),
	'confirmDiscard'             => __( 'Discard unsaved changes?', 'storyboards' ),
	'noBoards'                   => __( 'No boards yet. Create your first storyboard.', 'storyboards' ),
	'noScenes'                   => __( 'No scenes yet. Add your first shot.', 'storyboards' ),
	'addScene'                   => __( 'Add scene', 'storyboards' ),
	'insertSceneAfter'           => __( 'Insert scene after', 'storyboards' ),
	'insertSceneBetween'         => __( 'Insert scene here', 'storyboards' ),
	'list'                       => __( 'Board', 'storyboards' ),
	'viewMode'                   => __( 'View mode', 'storyboards' ),
	'timeline'                   => __( 'Timeline', 'storyboards' ),
	'scriptEmpty'                => __( 'No script', 'storyboards' ),
	'scriptPlaceholder'          => __( 'Write script…', 'storyboards' ),
	'notesPlaceholder'           => __( 'Notes…', 'storyboards' ),
	'notesEmpty'                 => __( 'No notes', 'storyboards' ),
	'copyAsText'                 => __( 'Text', 'storyboards' ),
	'copyAsJson'                 => __( 'JSON', 'storyboards' ),
	'jsonCopied'                 => __( 'JSON copied', 'storyboards' ),
	/* translators: %d: seconds estimated from the script */
	'durationAutoReset'          => __( 'Auto (ca. %ds)', 'storyboards' ),
	'durationManualHint'         => __( 'Duration set manually', 'storyboards' ),
	'copyScript'                 => __( 'Copy script', 'storyboards' ),
	'scriptCopied'               => __( 'Script copied', 'storyboards' ),
	'scriptsCopied'              => __( 'Scripts copied', 'storyboards' ),
	'noScriptToCopy'             => __( 'No script text to copy', 'storyboards' ),
	'speakEstimate'              => __( 'ca. %ds', 'storyboards' ),
	'speakEstimateHint'          => __( 'Estimated time to speak at a normal pace', 'storyboards' ),
	'selectScenes'               => __( 'Select', 'storyboards' ),
	'doneSelecting'              => __( 'Done', 'storyboards' ),
	'selectAll'                  => __( 'Select all', 'storyboards' ),
	'deselectAll'                => __( 'Deselect all', 'storyboards' ),
	'selectedCount'              => __( '%d selected', 'storyboards' ),
	'deleteSelected'             => __( 'Delete selected', 'storyboards' ),
	'confirmDeleteSelected'      => __( 'Delete %d selected scenes? This cannot be undone.', 'storyboards' ),
	'scenesDeleted'              => __( 'Scenes deleted', 'storyboards' ),
	'description'                => __( 'Description', 'storyboards' ),
	'script'                     => __( 'Script', 'storyboards' ),
	'boardUnavailable'           => __( 'This storyboard does not exist or is not shared for public viewing. Log in to see all boards.', 'storyboards' ),
	'toBoardsOverview'           => __( 'Go to the boards overview', 'storyboards' ),
	'sceneColor'                 => __( 'Color', 'storyboards' ),
	'noColor'                    => __( 'No color', 'storyboards' ),
	'allColors'                  => __( 'All', 'storyboards' ),
	'color_red'                  => __( 'Red', 'storyboards' ),
	'color_pink'                 => __( 'Pink', 'storyboards' ),
	'color_yellow'               => __( 'Yellow', 'storyboards' ),
	'color_green'                => __( 'Green', 'storyboards' ),
	'color_cyan'                 => __( 'Cyan', 'storyboards' ),
	'color_blue'                 => __( 'Blue', 'storyboards' ),
	'color_purple'               => __( 'Purple', 'storyboards' ),
	'color_brown'                => __( 'Brown', 'storyboards' ),
	'duration'                   => __( 'Duration (sec)', 'storyboards' ),
	'role'                       => __( 'Role', 'storyboards' ),
	'aRoll'                      => __( 'A-Roll', 'storyboards' ),
	'bRoll'                      => __( 'B-Roll', 'storyboards' ),
	'voiceover'                  => __( 'Voiceover', 'storyboards' ),
	'title'                      => __( 'Title', 'storyboards' ),
	'photo'                      => __( 'Photo', 'storyboards' ),
	'addPhoto'                   => __( 'Add photo', 'storyboards' ),
	'changePhoto'                => __( 'Change photo', 'storyboards' ),
	'removePhoto'                => __( 'Remove photo', 'storyboards' ),
	'takePhoto'                  => __( 'Take photo', 'storyboards' ),
	'chooseFromLibrary'          => __( 'Media library', 'storyboards' ),
	'mediaLibraryTitle'          => __( 'Choose scene photo', 'storyboards' ),
	'useSelectedPhoto'           => __( 'Use photo', 'storyboards' ),
	'mediaLibraryUnavailable'    => __( 'Media library is not available.', 'storyboards' ),
	'imagesOnly'                 => __( 'Only photos are allowed (JPEG, PNG, or WebP). Videos cannot be uploaded.', 'storyboards' ),
	'back'                       => __( 'All', 'storyboards' ),
	'total'                      => __( 'Total', 'storyboards' ),
	'scenes'                     => __( 'scenes', 'storyboards' ),
	'sceneOne'                   => __( '1 scene', 'storyboards' ),
	'scenesCount'                => __( '%d scenes', 'storyboards' ),
	'defaultDuration'            => __( 'default', 'storyboards' ),
	'compressing'                => __( 'Compressing image…', 'storyboards' ),
	'uploading'                  => __( 'Uploading…', 'storyboards' ),
	'errorGeneric'               => __( 'Something went wrong. Please try again.', 'storyboards' ),
	'laneA'                      => __( 'A', 'storyboards' ),
	'laneB'                      => __( 'B', 'storyboards' ),
	'laneAudio'                  => __( '1', 'storyboards' ),
	'laneAudio2'                 => __( '2', 'storyboards' ),
	'recordAudio'                => __( 'Record', 'storyboards' ),
	'stopRecording'              => __( 'Stop', 'storyboards' ),
	'voiceOver'                  => __( 'Voice over', 'storyboards' ),
	'tapToConfirmInsert'         => __( 'Tap again to add', 'storyboards' ),
	'tapToConfirmRecord'         => __( 'Tap again to record', 'storyboards' ),
	'addAtPlayhead'              => __( 'Add at playhead', 'storyboards' ),
	'recording'                  => __( 'Recording…', 'storyboards' ),
	'recordingProgress'          => __( '%1$s / %2$d sec', 'storyboards' ),
	'micDenied'                  => __( 'Microphone access was denied.', 'storyboards' ),
	'micUnsupported'             => __( 'Recording is not supported in this browser.', 'storyboards' ),
	'audioSaved'                 => __( 'Recording saved', 'storyboards' ),
	'audioTooLarge'              => __( 'Recording is too large (max 1 MB).', 'storyboards' ),
	'deleteAudio'                => __( 'Delete recording?', 'storyboards' ),
	'deleted'                    => __( 'Deleted', 'storyboards' ),
	'dragBRoll'                  => __( 'Drag B-roll to reposition', 'storyboards' ),
	'dragAudio'                  => __( 'Drag audio to reposition', 'storyboards' ),
	'emptyTimeline'              => __( 'Add scenes to build the timeline.', 'storyboards' ),
	'preview'                    => __( 'Preview', 'storyboards' ),
	'previewEmpty'               => __( 'No scene at playhead', 'storyboards' ),
	'playPreview'                => __( 'Play', 'storyboards' ),
	'pausePreview'               => __( 'Pause', 'storyboards' ),
	'playFromStart'              => __( 'Play from start', 'storyboards' ),
	'setPlayhead'                => __( 'Set playhead', 'storyboards' ),
	'previousScene'              => __( 'Previous scene', 'storyboards' ),
	'nextScene'                  => __( 'Next scene', 'storyboards' ),
	'scenePosition'              => __( '%1$d / %2$d', 'storyboards' ),
	'swipeScenes'                => __( 'Swipe for previous or next scene', 'storyboards' ),
	'saving'                     => __( 'Saving…', 'storyboards' ),
	'boardMenu'                  => __( 'Board options', 'storyboards' ),
	'renameBoard'                => __( 'Rename', 'storyboards' ),
	'boardCover'                 => __( 'Cover image', 'storyboards' ),
	'boardCoverHint'             => __( 'Shown on the boards overview.', 'storyboards' ),
	'removeCover'                => __( 'Remove cover', 'storyboards' ),
	'coverSaved'                 => __( 'Cover updated', 'storyboards' ),
	'boardRenamed'               => __( 'Board renamed', 'storyboards' ),
	'publicBoard'                => __( 'Public link', 'storyboards' ),
	'makePublic'                 => __( 'Make public', 'storyboards' ),
	'makePrivate'                => __( 'Make private', 'storyboards' ),
	'publicHint'                 => __( 'Anyone with the link can view this board (read-only).', 'storyboards' ),
	'copyLink'                   => __( 'Copy link', 'storyboards' ),
	'linkCopied'                 => __( 'Link copied', 'storyboards' ),
	'viewOnly'                   => __( 'View only', 'storyboards' ),
	'accountMenu'                => __( 'Account', 'storyboards' ),
	'logIn'                      => __( 'Log in', 'storyboards' ),
	'logOut'                     => __( 'Log out', 'storyboards' ),
	'dashboard'                  => __( 'Dashboard', 'storyboards' ),
	'exportPremiere'             => __( 'Export Premiere', 'storyboards' ),
	'exportFcp'                  => __( 'Export Final Cut', 'storyboards' ),
	'exportFcpMedia'             => __( 'Export Final Cut + Media', 'storyboards' ),
	'exportDone'                 => __( 'Export downloaded', 'storyboards' ),
	'exportEmpty'                => __( 'Add at least one A-roll scene before exporting.', 'storyboards' ),
	'unplacedScenes'             => __( 'Not placed', 'storyboards' ),
	'notPlaced'                  => __( 'Not placed', 'storyboards' ),
	'newSceneHere'               => __( 'New scene here', 'storyboards' ),
	'newSceneUnplaced'           => __( 'New scene', 'storyboards' ),
	'noUnplaced'                 => __( 'Every scene is on the timeline.', 'storyboards' ),
	'placeAtTarget'              => __( 'Click a scene to place it at the marker.', 'storyboards' ),
	'placeAtPlayhead'            => __( 'Click a scene to place it at the playhead, or drag it onto the timeline.', 'storyboards' ),
	'removeFromTimeline'         => __( 'Remove from timeline', 'storyboards' ),
);

$return_slug = Storyboards_Rewrite::requested_board_slug();
$return_url  = $return_slug
	? Storyboards_Rewrite::board_url( $return_slug )
	: Storyboards_Rewrite::app_url();
$is_logged_in = is_user_logged_in();

?><!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
	<meta name="robots" content="noindex, nofollow">
	<meta name="googlebot" content="noindex, nofollow">
	<meta name="theme-color" content="#ffffff">
	<meta name="apple-mobile-web-app-capable" content="yes">
	<title><?php echo esc_html__( 'Storyboards', 'storyboards' ); ?></title>
	<?php wp_head(); ?>
</head>
<body <?php body_class( 'sb-app' ); ?>>
<?php wp_body_open(); ?>
	<div class="sb-shell">
		<div id="sb-root"></div>
	</div>
	<script>
		window.StoryboardsConfig = <?php
		echo wp_json_encode(
			array(
				'restUrl'          => $rest_url,
				'nonce'            => $nonce,
				'homeUrl'          => home_url( '/' ),
				'appBase'          => Storyboards_Rewrite::app_url(),
				'initialBoardSlug' => Storyboards_Rewrite::requested_board_slug(),
				'canManage'        => Storyboards_Rewrite::can_manage(),
				'isLoggedIn'       => $is_logged_in,
				'loginUrl'         => wp_login_url( $return_url ),
				'logoutUrl'        => wp_logout_url( $return_url ),
				'dashboardUrl'     => admin_url(),
				'assetVer'         => $asset_ver,
				'i18n'             => $i18n,
			)
		);
		?>;
	</script>
	<script type="importmap">
		{
			"imports": {
				"storyboards-api": <?php echo wp_json_encode( STORYBOARDS_URL . 'assets/js/api.js?v=' . rawurlencode( (string) $asset_ver ) ); ?>,
				"storyboards-fcp-zip": <?php echo wp_json_encode( STORYBOARDS_URL . 'assets/js/fcp-zip.js?v=' . rawurlencode( (string) $asset_ver ) ); ?>
			}
		}
	</script>
	<script src="https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/Sortable.min.js" defer></script>
	<script type="module" src="<?php echo esc_url( STORYBOARDS_URL . 'assets/js/app.js?v=' . rawurlencode( $asset_ver ) ); ?>"></script>
	<?php wp_footer(); ?>
</body>
</html>
