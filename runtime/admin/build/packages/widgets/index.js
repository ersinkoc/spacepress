import '__i18n__';
var Lt=Object.create;var pt=Object.defineProperty;var Ct=Object.getOwnPropertyDescriptor;var Rt=Object.getOwnPropertyNames;var Dt=Object.getPrototypeOf,St=Object.prototype.hasOwnProperty;var D=(t,o)=>()=>(o||t((o={exports:{}}).exports,o),o.exports);var Mt=(t,o,i,l)=>{if(o&&typeof o=="object"||typeof o=="function")for(let u of Rt(o))!St.call(t,u)&&u!==i&&pt(t,u,{get:()=>o[u],enumerable:!(l=Ct(o,u))||l.enumerable});return t};var w=(t,o,i)=>(i=t!=null?Lt(Dt(t)):{},Mt(o||!t||!t.__esModule?pt(i,"default",{value:t,enumerable:!0}):i,t));var P=D((qt,lt)=>{"use strict";lt.exports=window.React});var q=D((Gt,dt)=>{"use strict";dt.exports=window.wp.components});var ft=D((Kt,ct)=>{"use strict";ct.exports=window.wp.data});var x=D((Yt,ut)=>{"use strict";ut.exports=window.wp.primitives});var _=D((Jt,gt)=>{"use strict";gt.exports=window.ReactJSXRuntime});var _t=D((br,yt)=>{"use strict";yt.exports=window.wp.apiFetch});var Nt=w(P(),1);import{useWidgetTypes as Et}from"@spacepress-admin/dashboard";var y=w(P(),1),T=w(q(),1),bt=w(ft(),1);var H=w(x(),1),G=w(_(),1),K=(0,G.jsx)(H.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,G.jsx)(H.Path,{d:"M6.75 20V10M12 20V5M17.25 20V14"})});var V=w(x(),1),Y=w(_(),1),J=(0,Y.jsx)(V.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,Y.jsx)(V.Path,{d:"M12 4.75C8.87453 4.75 6.21099 6.72773 5.19257 9.5M18.8074 14.5C19.0937 13.7207 19.25 12.8786 19.25 12C19.25 11.1214 19.0937 10.2793 18.8074 9.5C17.789 6.72773 15.1255 4.75 12 4.75M12 4.75C11 5.5 9 8.63218 9 12C9 15.3678 11 18.5 12 19.25M12 4.75C13 5.5 15 8.63218 15 12C15 15.3678 13 18.5 12 19.25M5.19257 9.5C4.90628 10.2793 4.75 11.1214 4.75 12C4.75 12.8786 4.90629 13.7207 5.19257 14.5C6.21099 17.2723 8.87453 19.25 12 19.25M12 19.25C15.1255 19.25 17.789 17.2723 18.8074 14.5M5.19257 9.5L18.8074 9.5M5.19257 14.5L18.8074 14.5",strokeLinejoin:"round"})});var A=w(x(),1),Z=w(_(),1),M=(0,Z.jsx)(A.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,Z.jsx)(A.Path,{d:"M10 17.5H21M6.5 12H17.5M3 6.5H14",strokeLinejoin:"round"})});var B=w(x(),1),Q=w(_(),1),X=(0,Q.jsx)(B.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,Q.jsx)(B.Path,{d:"M4 14H20M4 18H20M4 10H20M4 6H13"})});var I=w(x(),1),tt=w(_(),1),W=(0,tt.jsx)(I.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,tt.jsx)(I.Path,{d:"M7 10H8.5M10 10H17M7 14H8.5M10 14H17M6 19.25H18C18.6904 19.25 19.25 18.6904 19.25 18V6C19.25 5.30964 18.6904 4.75 18 4.75H6C5.30964 4.75 4.75 5.30964 4.75 6V18C4.75 18.6904 5.30964 19.25 6 19.25Z"})});var $=w(x(),1),rt=w(_(),1),ot=(0,rt.jsx)($.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,rt.jsx)($.Path,{d:"M4.75 10.25V19.25H10.25M4.75 10.25H3.75V9L4.75 4.75H8.5M4.75 10.25H8M19.25 10.25V19.25H13.75M19.25 10.25H20.25V9L19.25 4.75H15.5M19.25 10.25H16M13.75 19.25V13.7H10.25V19.25M13.75 19.25H10.25M12 4.75V10.25M12 4.75H15.5M12 4.75H8.5M12 10.25H16M12 10.25H8M16 10.25V9L15.5 4.75M8 10.25V9L8.5 4.75"})});var U=w(x(),1),et=w(_(),1),it=(0,et.jsx)(U.SVG,{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",style:{fill:"none"},stroke:"currentColor",strokeWidth:"1.5",children:(0,et.jsx)(U.Path,{d:"M19.25 12V6C19.25 5.30964 18.6904 4.75 18 4.75H12M19.25 12V18C19.25 18.6904 18.6904 19.25 18 19.25H12M19.25 12H4.75M4.75 12V18C4.75 18.6904 5.30964 19.25 6 19.25H12M4.75 12V6C4.75 5.30964 5.30964 4.75 6 4.75H12M12 4.75V19.25"})});var r=w(_(),1);import{RouterLink as C}from"@spacepress-admin/admin-toolkit";import{store as Wt}from"@spacepress-admin/boot";import{bootstrap as F,getAdminClient as wt,list as O,native as Tt,schema as j,singularLabel as jt}from"@spacepress-admin/schema";function Pt(t){if(typeof t!="string"||!t)return"";let o=t.includes("T")&&!/[zZ]|[+-]\d{2}:?\d{2}$/.test(t)?`${t}Z`:t,i=new Date(o);return Number.isNaN(i.getTime())?"":new Intl.DateTimeFormat(void 0,{month:"short",day:"numeric"}).format(i)}function ht(t,o){let i=t.title?o[t.title]:o[t.primaryKey];return i==null||i===""?`#${String(o[t.primaryKey])}`:String(i)}function Ht({setError:t}){let[o,i]=(0,y.useState)([]),[l,u]=(0,y.useState)(!0);return(0,y.useEffect)(()=>{let e=!0,n=F();return j().then(async p=>{let b=Object.values(p.collections).filter(f=>n.readable.includes(f.name)&&!f.ui?.hidden),h=await Promise.all(b.slice(0,8).map(async f=>{try{let s=await O(f,{page:1,perPage:1});return{collection:f,count:s.total!==void 0?s.total:s.hasMore?null:s.rows.length,canCreate:wt().canCreate(f)}}catch{return{collection:f,count:null,canCreate:wt().canCreate(f)}}}));e&&(i(h),u(!1))}).catch(p=>{e&&(u(!1),t?.({message:p instanceof Error?p.message:"Unable to load collections."}))}),()=>{e=!1}},[t]),l?(0,r.jsxs)("div",{className:"sp-widget__loading",children:[(0,r.jsx)(T.Spinner,{}),(0,r.jsx)("span",{children:"Loading collections\u2026"})]}):o.length===0?(0,r.jsx)("div",{className:"sp-widget__empty",children:"No collections defined in this app yet."}):(0,r.jsx)("div",{className:"sp-widget",children:(0,r.jsx)("ul",{className:"sp-widget__list",children:o.map(({collection:e,count:n,canCreate:p})=>(0,r.jsxs)("li",{className:"sp-widget__row",children:[(0,r.jsxs)("div",{className:"sp-widget__row-main",children:[(0,r.jsx)(C,{className:"sp-widget__row-title",to:`/collections/${e.name}`,children:e.label}),e.ui?.description&&(0,r.jsx)("span",{className:"sp-widget__row-meta",children:e.ui.description})]}),(0,r.jsxs)("div",{className:"sp-widget__row-actions",children:[n!==null&&(0,r.jsx)("span",{className:"sp-widget__count",children:n}),p&&(0,r.jsxs)(C,{className:"sp-widget__link-chip",to:`/collections/${e.name}/-/new`,children:["+ ",jt(e)]})]})]},e.name))})})}function Vt({setError:t}){let[o,i]=(0,y.useState)([]),[l,u]=(0,y.useState)(!0);return(0,y.useEffect)(()=>{let e=!0,n=F();return j().then(async p=>{let b=Object.values(p.collections).filter(s=>n.readable.includes(s.name)&&!s.ui?.hidden).slice(0,4),f=(await Promise.all(b.map(async s=>{try{return(await O(s,{page:1,perPage:5,orderBy:Tt(s.name)?"_modified":s.primaryKey,direction:"desc"})).rows.map(g=>{let c=typeof g._modified=="string"&&g._modified||typeof g.publishedAt=="string"&&g.publishedAt||"",a=c?Date.parse(c):0;return{id:`${s.name}:${String(g[s.primaryKey])}`,title:ht(s,g),collectionLabel:s.label,to:`/collections/${s.name}/${encodeURIComponent(String(g[s.primaryKey]))}`,updated:Pt(c),sortKey:Number.isNaN(a)?0:a}})}catch{return[]}}))).flat().sort((s,d)=>d.sortKey-s.sortKey).slice(0,7);e&&(i(f),u(!1))}).catch(p=>{e&&(u(!1),t?.({message:p instanceof Error?p.message:"Unable to load recent activity."}))}),()=>{e=!1}},[t]),l?(0,r.jsxs)("div",{className:"sp-widget__loading",children:[(0,r.jsx)(T.Spinner,{}),(0,r.jsx)("span",{children:"Loading recent updates\u2026"})]}):o.length===0?(0,r.jsx)("div",{className:"sp-widget__empty",children:"No recent entries yet."}):(0,r.jsx)("div",{className:"sp-widget",children:(0,r.jsx)("ul",{className:"sp-widget__list",children:o.map(e=>(0,r.jsx)("li",{className:"sp-widget__row",children:(0,r.jsxs)("div",{className:"sp-widget__row-main",children:[(0,r.jsx)(C,{className:"sp-widget__row-title",to:e.to,children:e.title}),(0,r.jsxs)("span",{className:"sp-widget__row-meta",children:[(0,r.jsx)("span",{className:"sp-widget__pill",children:e.collectionLabel}),e.updated&&(0,r.jsx)("span",{children:e.updated})]})]})},e.id))})})}function At({setBadge:t,setError:o}){let[i,l]=(0,y.useState)([]),[u,e]=(0,y.useState)(!0);return(0,y.useEffect)(()=>{let n=!0,p=F();return j().then(async b=>{let h=Object.values(b.collections).filter(d=>p.readable.includes(d.name)&&!d.ui?.hidden&&!!d.columns.status?.options?.includes("draft")).slice(0,4),s=(await Promise.all(h.map(async d=>{try{return(await O(d,{page:1,perPage:5,status:"draft"})).rows.map(c=>({id:`${d.name}:${String(c[d.primaryKey])}`,title:ht(d,c),collectionLabel:d.label,status:String(c.status??"draft"),to:`/collections/${d.name}/${encodeURIComponent(String(c[d.primaryKey]))}`}))}catch{return[]}}))).flat().slice(0,6);n&&(l(s),t?.(s.length>0?s.length:null),e(!1))}).catch(b=>{n&&(e(!1),o?.({message:b instanceof Error?b.message:"Unable to load drafts."}))}),()=>{n=!1}},[t,o]),u?(0,r.jsxs)("div",{className:"sp-widget__loading",children:[(0,r.jsx)(T.Spinner,{}),(0,r.jsx)("span",{children:"Checking drafts\u2026"})]}):i.length===0?(0,r.jsx)("div",{className:"sp-widget__empty",children:"All clear \u2014 no drafts waiting to be published."}):(0,r.jsx)("div",{className:"sp-widget",children:(0,r.jsx)("ul",{className:"sp-widget__list",children:i.map(n=>(0,r.jsxs)("li",{className:"sp-widget__row",children:[(0,r.jsxs)("div",{className:"sp-widget__row-main",children:[(0,r.jsx)(C,{className:"sp-widget__row-title",to:n.to,children:n.title}),(0,r.jsx)("span",{className:"sp-widget__row-meta",children:(0,r.jsx)("span",{children:n.collectionLabel})})]}),(0,r.jsx)("span",{className:"sp-widget__pill is-warning",children:n.status})]},n.id))})})}function Bt(){let{context:t,menu:o}=(0,bt.useSelect)(e=>{let n=e(Wt);return{context:n.getDashboardContext(),menu:n.getMenuItems()}},[]),i=o.filter(({id:e,to:n})=>n&&["design-styles","users-identity","settings"].includes(e)),[l,u]=(0,y.useState)(null);return(0,y.useEffect)(()=>{let e=!0;return j().then(n=>{if(!e)return;let p=Object.values(n.collections),b=p.filter(h=>h.storage==="table").length;u({collections:p.length-b,tables:b,globals:Object.keys(n.globals).length})}).catch(()=>{e&&u({collections:0,tables:0,globals:0})}),()=>{e=!1}},[]),(0,r.jsxs)("div",{className:"sp-widget",children:[(0,r.jsxs)("div",{className:"sp-widget__metrics",children:[(0,r.jsxs)("div",{className:"sp-widget__metric",children:[(0,r.jsx)("span",{className:"sp-widget__metric-label",children:"Collections"}),(0,r.jsx)("span",{className:"sp-widget__metric-value",children:l?l.collections:"\u2014"})]}),(0,r.jsxs)("div",{className:"sp-widget__metric",children:[(0,r.jsx)("span",{className:"sp-widget__metric-label",children:"Tables"}),(0,r.jsx)("span",{className:"sp-widget__metric-value",children:l?l.tables:"\u2014"})]}),(0,r.jsxs)("div",{className:"sp-widget__metric",children:[(0,r.jsx)("span",{className:"sp-widget__metric-label",children:"Globals"}),(0,r.jsx)("span",{className:"sp-widget__metric-value",children:l?l.globals:"\u2014"})]})]}),(0,r.jsxs)("dl",{className:"sp-widget__summary",children:[(0,r.jsxs)("div",{className:"sp-widget__summary-row",children:[(0,r.jsx)("dt",{children:"Runtime"}),(0,r.jsx)("dd",{children:t?.managed?"Spacefast Managed":"Self-Hosted"})]}),Array.isArray(t?.dashboards)&&t.dashboards.length>0&&(0,r.jsxs)("div",{className:"sp-widget__summary-row",children:[(0,r.jsx)("dt",{children:"Custom Dashboards"}),(0,r.jsx)("dd",{children:t.dashboards.length})]})]}),(0,r.jsxs)("div",{className:"sp-widget__quick-links",children:[i.map(({id:e,to:n,label:p})=>(0,r.jsx)(C,{className:"sp-widget__link-chip",to:n,children:p},e)),l&&l.globals>0&&(0,r.jsx)(C,{className:"sp-widget__link-chip",to:"/globals",children:"Globals"})]})]})}function It({setError:t}){let[o,i]=(0,y.useState)([]),[l,u]=(0,y.useState)(!0);return(0,y.useEffect)(()=>{let e=!0,n=F();return j().then(async p=>{let b=Object.values(p.collections).filter(f=>n.readable.includes(f.name)&&(f.ui?.group==="commerce"||/product|order|cart|customer|subscription/i.test(f.name))),h=await Promise.all(b.slice(0,4).map(async f=>{try{let s=await O(f,{page:1,perPage:1});return{name:f.name,label:f.label,count:s.total!==void 0?s.total:s.hasMore?null:s.rows.length,to:`/collections/${f.name}`}}catch{return{name:f.name,label:f.label,count:null,to:`/collections/${f.name}`}}}));e&&(i(h),u(!1))}).catch(p=>{e&&(u(!1),t?.({message:p instanceof Error?p.message:"Unable to load store metrics."}))}),()=>{e=!1}},[t]),l?(0,r.jsxs)("div",{className:"sp-widget__loading",children:[(0,r.jsx)(T.Spinner,{}),(0,r.jsx)("span",{children:"Loading store\u2026"})]}):o.length===0?(0,r.jsx)("div",{className:"sp-widget__empty",children:"Store is active. Add products or orders to see live metrics here."}):(0,r.jsx)("div",{className:"sp-widget",children:(0,r.jsx)("div",{className:"sp-widget__metrics",children:o.map(e=>(0,r.jsxs)(C,{to:e.to,className:"sp-widget__metric",style:{textDecoration:"none"},children:[(0,r.jsx)("span",{className:"sp-widget__metric-label",children:e.label}),(0,r.jsx)("span",{className:"sp-widget__metric-value",children:e.count!==null?e.count:"\u2014"})]},e.name))})})}var nt=[{name:"sp/content-overview",title:"Content Overview",description:"Live counts and quick create actions for your collections.",icon:X,example:{},defaults:{width:2,height:2},render:Ht},{name:"sp/recent-activity",title:"Recent Activity",description:"Recently updated entries across your collections.",icon:M,example:{},defaults:{width:2,height:2},render:Vt},{name:"sp/drafts-queue",title:"Drafts & Review",description:"Draft entries waiting to be published.",icon:W,example:{},defaults:{width:2,height:2},render:At},{name:"sp/app-status",title:"App Status",description:"Schema overview and shortcuts to settings.",icon:J,example:{},defaults:{width:2,height:2},render:Bt},{name:"sp/store-pulse",title:"Store Pulse",description:"Live product and order totals for your storefront.",icon:ot,example:{},defaults:{width:2,height:2},render:It}];var L=w(P(),1),xt=w(_t(),1),z=w(q(),1);var m=w(_(),1);import{RouterLink as $t}from"@spacepress-admin/admin-toolkit";function R(t,o){return o?o.split(".").reduce((i,l)=>i!==null&&typeof i=="object"?i[l]:void 0,t):t}function Ut(t,o){let i=`/wp-abilities/v1/abilities/${t}/run`;if(!o||Object.keys(o).length===0)return i;let l=new URLSearchParams,u=(e,n)=>{if(n!=null)if(typeof n=="object")for(let[p,b]of Object.entries(n))u(`${e}[${p}]`,b);else l.append(e,String(n))};for(let[e,n]of Object.entries(o))u(`input[${e}]`,n);return`${i}?${l.toString()}`}function vt(t,o){return t==null?"\u2014":typeof t=="number"?o==="currency"?new Intl.NumberFormat(void 0,{style:"currency",currency:"USD",maximumFractionDigits:2}).format(t):o==="percent"?`${t}%`:new Intl.NumberFormat().format(t):String(t)}function N(t){return t.id??t.key??""}function kt(t){return t.label??t.id??t.key??""}function E(t){if(t.format)return t.format;if(t.type==="datetime")return"date";if(t.type==="number"||t.type==="integer")return"number"}function S(t,o){if(t==null||t==="")return"\u2014";if(typeof t=="boolean")return t?"Yes":"No";if(o==="date"&&typeof t=="string"){let i=new Date(t);if(!Number.isNaN(i.getTime()))return new Intl.DateTimeFormat(void 0,{month:"short",day:"numeric"}).format(i)}return o==="number"&&typeof t=="number"?new Intl.NumberFormat().format(t):typeof t=="object"?JSON.stringify(t):String(t)}function Ft({definition:t,setError:o}){let[i,l]=(0,L.useState)(null),[u,e]=(0,L.useState)(!0),[n,p]=(0,L.useState)(0),b=t.ability||t.action||"",h=(0,L.useCallback)(()=>{p(d=>d+1)},[]);if((0,L.useEffect)(()=>{let d=!0;return e(!0),o?.(null),(0,xt.default)({path:Ut(b,t.input)}).then(g=>{d&&(l(g),e(!1))}).catch(g=>{if(!d)return;e(!1);let c=g&&typeof g=="object"&&"message"in g?String(g.message):"Unable to load widget data.";o?.({message:c,action:{label:"Retry",onClick:()=>{o?.(null),h()}}})}),()=>{d=!1}},[b,t.input,n,h,o]),u)return(0,m.jsxs)("div",{className:"sp-widget__loading",children:[(0,m.jsx)(z.Spinner,{}),(0,m.jsx)("span",{children:"Loading\u2026"})]});let f=t.display??"summary",s=null;if(f==="metrics"){let d=t.metrics??[],g=i&&typeof i=="object"&&!Array.isArray(i)?i:{},c=d.length>0?d.map((a,k)=>{let v=a.path??a.key??a.id??"";return{key:a.id??a.key??a.path??`m${k}`,label:a.label,value:vt(R(g,v),a.format)}}):Object.entries(g).map(([a,k])=>({key:a,label:a,value:vt(k)}));s=c.length?(0,m.jsx)("div",{className:"sp-widget__metrics",children:c.map(a=>(0,m.jsxs)("div",{className:"sp-widget__metric",children:[(0,m.jsx)("span",{className:"sp-widget__metric-label",children:a.label}),(0,m.jsx)("span",{className:"sp-widget__metric-value",children:a.value})]},a.key))}):(0,m.jsx)("div",{className:"sp-widget__empty",children:"No metrics available."})}else if(f==="list"||f==="table"){let d=R(i,t.items),g=Array.isArray(d)?d.filter(a=>a!==null&&typeof a=="object"):[],c=t.fields&&t.fields.length>0?t.fields:g[0]?Object.keys(g[0]).slice(0,4).map(a=>({id:a,label:a})):[];if(g.length===0)s=(0,m.jsx)("div",{className:"sp-widget__empty",children:"No items to display."});else if(f==="table")s=(0,m.jsx)("div",{className:"sp-widget__table-wrap",children:(0,m.jsxs)("table",{className:"sp-widget__table",children:[(0,m.jsx)("thead",{children:(0,m.jsx)("tr",{children:c.map(a=>(0,m.jsx)("th",{children:kt(a)},N(a)))})}),(0,m.jsx)("tbody",{children:g.slice(0,10).map((a,k)=>(0,m.jsx)("tr",{children:c.map(v=>(0,m.jsx)("td",{children:v.format==="badge"?(0,m.jsx)("span",{className:"sp-widget__pill",children:S(R(a,N(v)))}):S(R(a,N(v)),E(v))},N(v)))},String(a.id??k)))})]})});else{let[a,...k]=c;s=(0,m.jsx)("ul",{className:"sp-widget__list",children:g.slice(0,8).map((v,st)=>(0,m.jsx)("li",{className:"sp-widget__row",children:(0,m.jsxs)("div",{className:"sp-widget__row-main",children:[(0,m.jsx)("span",{className:"sp-widget__row-title",children:a?S(R(v,N(a)),E(a)):`#${st+1}`}),k.length>0&&(0,m.jsx)("span",{className:"sp-widget__row-meta",children:k.slice(0,2).map(mt=>S(R(v,N(mt)),E(mt))).join(" \xB7 ")})]})},String(v.id??st)))})}}else{let d=i&&typeof i=="object"&&!Array.isArray(i)?i:{Value:i},g=t.fields&&t.fields.length>0?t.fields.map(c=>({key:N(c),label:kt(c),value:S(R(d,N(c)),E(c))})):Object.entries(d).slice(0,8).map(([c,a])=>({key:c,label:c,value:S(a)}));s=(0,m.jsx)("dl",{className:"sp-widget__summary",children:g.map(c=>(0,m.jsxs)("div",{className:"sp-widget__summary-row",children:[(0,m.jsx)("dt",{children:c.label}),(0,m.jsx)("dd",{children:c.value})]},c.key))})}return(0,m.jsxs)("div",{className:"sp-widget",children:[s,(0,m.jsxs)("div",{className:"sp-widget__footer",children:[t.link?(0,m.jsx)($t,{to:t.link.to,className:"sp-widget__link-chip",children:t.link.label}):(0,m.jsx)("span",{}),(0,m.jsx)(z.Button,{variant:"tertiary",size:"small",onClick:h,children:"Refresh"})]})]})}function Ot(t){switch(t){case"metrics":return K;case"table":return it;case"list":return M;default:return W}}function at(t){let o=i=>(0,m.jsx)(Ft,{definition:t,setError:i.setError});return{name:t.type||`sp-widget/${t.id}`,title:t.title,description:t.description,info:t.info,icon:Ot(t.display),example:{},defaults:{width:t.width??2,height:t.height??2},render:o}}if(!document.head.querySelector("style[data-wp-hash='5b24655e59']")){let t=document.createElement("style");t.setAttribute("data-wp-hash","5b24655e59"),t.appendChild(document.createTextNode(`.sp-widget {
  height: 100%;
  color: var(--wpds-color-foreground-content-neutral);
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  display: flex;
}

.sp-widget__loading, .sp-widget__empty {
  color: var(--wpds-color-foreground-content-neutral-weak);
  align-items: center;
  gap: 8px;
  padding: 12px 0;
  display: flex;
}

.sp-widget__list {
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
}

.sp-widget__row {
  border-radius: var(--wpds-border-radius-sm);
  border: 1px solid var(--wpds-color-stroke-surface-neutral-weak);
  background: var(--wpds-color-background-surface-neutral);
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  display: flex;
}

.sp-widget__row-main {
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  display: flex;
}

.sp-widget__row-title {
  color: var(--wpds-color-foreground-content-neutral);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  text-decoration: none;
  overflow: hidden;
}

.sp-widget__row-title:hover {
  text-decoration: underline;
}

.sp-widget__row-meta {
  color: var(--wpds-color-foreground-content-neutral-weak);
  align-items: center;
  gap: 6px;
  font-size: 12px;
  display: flex;
}

.sp-widget__row-actions {
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  display: flex;
}

.sp-widget__count {
  font-variant-numeric: tabular-nums;
  border-radius: var(--wpds-border-radius-sm);
  background: var(--wpds-color-background-surface-neutral-weak);
  color: var(--wpds-color-foreground-content-neutral);
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
}

.sp-widget__pill {
  border-radius: var(--wpds-border-radius-sm);
  background: var(--wpds-color-background-surface-neutral-weak);
  color: var(--wpds-color-foreground-content-neutral-weak);
  align-items: center;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 500;
  display: inline-flex;
}

.sp-widget__pill.is-success {
  background: var(--wpds-color-background-surface-success-weak);
  color: var(--wpds-color-foreground-content-success);
}

.sp-widget__pill.is-info {
  background: var(--wpds-color-background-surface-info-weak);
  color: var(--wpds-color-foreground-content-info);
}

.sp-widget__pill.is-warning {
  background: var(--wpds-color-background-surface-warning-weak);
  color: var(--wpds-color-foreground-content-warning);
}

.sp-widget__pill.is-error {
  background: var(--wpds-color-background-surface-error-weak);
  color: var(--wpds-color-foreground-content-error);
}

.sp-widget__metrics {
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 10px;
  display: grid;
}

.sp-widget__metric {
  border-radius: var(--wpds-border-radius-md);
  border: 1px solid var(--wpds-color-stroke-surface-neutral-weak);
  background: var(--wpds-color-background-surface-neutral-weak);
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  display: flex;
}

.sp-widget__metric-label {
  color: var(--wpds-color-foreground-content-neutral-weak);
  font-size: 11px;
  font-weight: 500;
}

.sp-widget__metric-value {
  font-variant-numeric: tabular-nums;
  color: var(--wpds-color-foreground-content-neutral);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
}

.sp-widget__table-wrap {
  overflow-x: auto;
}

.sp-widget__table {
  border-collapse: collapse;
  width: 100%;
  font-size: 12px;
}

.sp-widget__table th, .sp-widget__table td {
  text-align: left;
  border-bottom: 1px solid var(--wpds-color-stroke-surface-neutral-weak);
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 24ch;
  padding: 6px 8px;
  overflow: hidden;
}

.sp-widget__table th {
  color: var(--wpds-color-foreground-content-neutral-weak);
  font-weight: 600;
}

.sp-widget__summary {
  gap: 6px;
  margin: 0;
  display: grid;
}

.sp-widget__summary-row {
  border-bottom: 1px solid var(--wpds-color-stroke-surface-neutral-weak);
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  padding: 5px 0;
  display: flex;
}

.sp-widget__summary-row dt {
  color: var(--wpds-color-foreground-content-neutral-weak);
  margin: 0;
}

.sp-widget__summary-row dd {
  text-align: right;
  margin: 0;
  font-weight: 500;
}

.sp-widget__quick-links {
  flex-wrap: wrap;
  gap: 6px;
  display: flex;
}

.sp-widget__link-chip {
  border-radius: var(--wpds-border-radius-sm);
  border: 1px solid var(--wpds-color-stroke-surface-neutral);
  background: var(--wpds-color-background-surface-neutral);
  color: var(--wpds-color-foreground-content-neutral);
  align-items: center;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  display: inline-flex;
}

.sp-widget__link-chip:hover {
  background: var(--wpds-color-background-surface-neutral-weak);
}

.sp-widget__footer {
  border-top: 1px solid var(--wpds-color-stroke-surface-neutral-weak);
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding-top: 8px;
  display: flex;
}
`)),document.head.appendChild(t)}function Lr(t,o=[],i){let l=Et(t);return(0,Nt.useMemo)(()=>{let u=nt.filter(b=>b.name!=="sp/store-pulse"||i?.has_store!==!1),e=o.map(at),n=new Set,p=[];for(let b of[u,e,l])for(let h of b)n.has(h.name)||(n.add(h.name),p.push(h));return p},[l,o,i?.has_store])}export{nt as BUILTIN_WIDGET_TYPES,at as toDashboardWidgetType,Lr as useSpacePressWidgetTypes};
