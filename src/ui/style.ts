/** 画面の見た目。窓の中だけに効くよう、すべて `.odh` の下に書く（色は明示する: 本体の配色に依らず読める）。 */
export const STYLE = `
.odh{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;background:#fff;color:#1f2933;font:14px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans JP",sans-serif}
.odh *{box-sizing:border-box}
.odh-head{padding:12px 16px 4px}
.odh h1{font-size:18px;margin:0}
.odh h2{font-size:15px;margin:12px 0 6px}
.odh-disclaimer{margin:4px 0 0;font-size:12px;color:#52606d}
.odh-tabs{display:flex;gap:4px;padding:8px 16px 0;border-bottom:1px solid #cbd2d9}
.odh-tab{border:1px solid transparent;border-bottom:none;background:none;color:#334e68;padding:6px 14px;font:inherit;cursor:pointer;border-radius:6px 6px 0 0}
.odh-tab-on{background:#fff;border-color:#cbd2d9;color:#102a43;font-weight:600;margin-bottom:-1px}
.odh-body{flex:1;min-height:0;overflow:auto;padding:12px 16px}
.odh-activity{min-height:24px;padding:2px 16px;font-size:12px;color:#334e68;border-top:1px solid #e4e7eb;background:#f5f7fa}
.odh-card{border:1px solid #cbd2d9;border-radius:8px;padding:10px 12px;margin:0 0 10px;background:#fff}
.odh-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.odh-card-title{flex:1;min-width:200px;overflow-wrap:anywhere}
.odh-desc{margin:6px 0 0;color:#3e4c59;font-size:13px;overflow-wrap:anywhere}
.odh-meta{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:6px;font-size:13px;color:#3e4c59}
.odh-lic{display:inline-flex;gap:4px;flex-wrap:wrap}
.odh-url{margin-top:4px;font-size:12px;color:#52606d;overflow-wrap:anywhere}
.odh-url code,.odh-confirm code{user-select:all;background:#f5f7fa;color:#243b53;padding:0 4px;border-radius:3px}
.odh-chip{display:inline-block;padding:0 8px;border-radius:10px;font-size:12px;line-height:20px;background:#e4e7eb;color:#243b53;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}
.odh-chip-warn{background:#fff3c4;color:#8d2b0b}
.odh-chip-bad{background:#ffe3e3;color:#8a041a}
.odh-src{background:#d9e2ec;color:#102a43;font-weight:600}
.odh-st-present{background:#c6f7e2;color:#014d40}
.odh-st-present-elsewhere{background:#c6f7e2;color:#014d40}
.odh-st-study-present{background:#fff3c4;color:#8d2b0b}
.odh-st-partial{background:#fff3c4;color:#8d2b0b}
.odh-st-removed{background:#ffe3e3;color:#8a041a}
.odh-files{margin-top:8px;border-top:1px solid #e4e7eb;max-height:220px;overflow:auto}
.odh-file{display:grid;grid-template-columns:20px minmax(0,1fr) 90px minmax(0,1fr);gap:8px;align-items:center;padding:3px 0;font-size:13px;border-bottom:1px solid #f0f2f5}
.odh-file-off{color:#7b8794}
.odh-file-name{overflow-wrap:anywhere}
.odh-file-size{text-align:right;font-variant-numeric:tabular-nums}
.odh-file-note{font-size:12px;color:#52606d}
.odh-small{font-size:12px;color:#52606d;margin:4px 0}
.odh-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
.odh-btn{border:1px solid #9aa5b1;background:#fff;color:#102a43;border-radius:6px;padding:5px 12px;font:inherit;cursor:pointer}
.odh-btn:disabled{color:#9aa5b1;border-color:#cbd2d9;cursor:default}
.odh-primary{background:#0b5cad;border-color:#0b5cad;color:#fff}
.odh-primary:disabled{background:#9fb3c8;border-color:#9fb3c8;color:#fff}
.odh-confirm{margin-top:10px;padding:10px 12px;border:1px solid #0b5cad;border-radius:8px;background:#f0f7ff;color:#102a43}
.odh-confirm p{margin:4px 0}
.odh-confirm dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:2px 12px;margin:6px 0;font-size:13px}
.odh-confirm dt{color:#52606d}
.odh-confirm dd{margin:0;overflow-wrap:anywhere}
.odh-note{font-size:12px;color:#8d2b0b}
.odh-check{display:flex;gap:6px;align-items:center;margin-top:6px}
.odh-progress{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;padding:8px 12px;border-radius:8px;background:#f5f7fa;color:#102a43}
.odh-progress progress{width:220px}
.odh-result{margin-top:10px;padding:8px 12px;border-radius:8px;font-size:13px}
.odh-result p{margin:2px 0}
.odh-result-ok{background:#e3f9e5;color:#05400a}
.odh-result-warn{background:#fffbea;color:#8d2b0b}
.odh-result-err{background:#ffe3e3;color:#610316}
.odh-msg{padding:8px 12px;border-radius:8px;background:#f5f7fa;color:#243b53}
.odh-warn{background:#fffbea;color:#8d2b0b}
.odh-err{background:#ffe3e3;color:#610316}
.odh-searchbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.odh-searchbar input[type=search],.odh-searchbar input[type=password]{flex:1;min-width:180px}
.odh input[type=search],.odh input[type=password],.odh select{border:1px solid #9aa5b1;border-radius:6px;padding:5px 8px;font:inherit;background:#fff;color:#102a43}
.odh-list{display:flex;flex-direction:column;gap:2px;margin-top:8px}
.odh-list-cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.odh-row{display:flex;gap:12px;text-align:left;border:1px solid #e4e7eb;background:#fff;color:#102a43;border-radius:6px;padding:5px 10px;font:inherit;cursor:pointer;overflow-wrap:anywhere}
.odh-row:hover:not(:disabled){background:#f0f7ff}
.odh-key{margin:8px 0;padding:6px 10px;border:1px solid #e4e7eb;border-radius:8px}
.odh-key summary{cursor:pointer}
`;
