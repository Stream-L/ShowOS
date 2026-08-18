# Iteration 0014: Runtime Bootstrap, Barrage Layers, and Quiz Media

## Decisions

1. Opening the Runtime window loads the latest Show configuration before the
   window appears when Runtime is in `READY` or `ENDED`. An already playing or
   paused background Runtime is never replaced; later edits remain an explicit
   update notice and safety-boundary action.
2. Barrage settings include an internal audience-service switch, default off.
   The service does not listen while disabled.
3. Barrage rendering supports native messages or a sandboxed local HTML layer.
   The layer path is a current-Show resource-relative path and renders above all
   output content without Node.js or arbitrary filesystem access.
4. The lottery template uses a light neutral default background.
5. The quiz template keeps answer controls in the main question area, moves
   data loading to the lower right, and supports an optional `插图文件` column.
   The built-in illustration is embedded. Custom workbook illustrations are
   selected together with the workbook and matched by safe file name in
   browser memory, because imported Show resources are renamed and grouped by
   type. Traversal and remote URLs are not accepted.

## Acceptance

- A newly opened Runtime immediately shows the current Program list.
- Internal barrage is off for new and migrated Shows until explicitly enabled.
- The sample barrage HTML can be selected from the resource pool and shown or
  hidden above either output.
- Quiz answer controls remain visible at 1440x900, 1280x800, and 390x844.
- The example workbook loads a question with a visible image when the workbook
  and its referenced image files are selected together.
