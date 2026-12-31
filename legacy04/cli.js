"use strict";
const fs=require("node:fs"),{Replay,parseCSV,asCSV}=require("./replay");
const E=require("./v03")(),L=require("./expressions")(),M=require("./frozen03.json");
const [input,output,lock,formula,mode]=process.argv.slice(2);
const g=JSON.parse(fs.readFileSync(lock,"utf8")).chosen;
if(fs.statSync(input).size>3000000)throw Error("oversized CSV");
const rows=Replay(E,L,M,g)(parseCSV(fs.readFileSync(input,"utf8")),formula,mode);
fs.writeFileSync(output,asCSV(rows),{flag:"wx"});
console.log(rows.length,"rows,",rows.filter(r=>r.active).length,"active");
