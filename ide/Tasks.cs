using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace ProjectX {
partial class Studio {
 Doc running;
 Process process;
 string snapshot,mode,output,buildFolder;
 bool paused,failed;
 readonly DispatcherTimer timeout=new DispatcherTimer{Interval=TimeSpan.FromSeconds(25)};
 readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=3000000};
 void Controls(){
  bool idle=running==null;
  foreach(string id in new[]{"Check","Interpret","Run","Publish","Design","Review","ProjectDebug"})UI<Button>(id).IsEnabled=idle;
  UI<Button>("Debug").IsEnabled=idle||paused;
  UI<Button>("Debug").Content=paused?"继续  F5":"调试  F5";
  UI<Button>("Stop").IsEnabled=!idle;
  foreach(string id in new[]{"Into","Next","Out"})UI<Button>(id).IsEnabled=paused;
  UI<TextBlock>("DebugState").Text=idle?"未运行":paused?"已暂停":"执行中";
  UI<Button>("ShowBuild").IsEnabled=Directory.Exists(buildFolder);
 }
 void AddRow(string group,string text,string color="A4B7CF",string value=null,Action navigate=null){
  var panel=UI<StackPanel>(group);
  var row=new StackPanel{Margin=new Thickness(16,4,10,5)};
  row.Children.Add(new TextBlock{Text=text,Foreground=Ink(color),FontSize=13,TextTrimming=TextTrimming.CharacterEllipsis,ToolTip=text});
  if(value!=null)row.Children.Add(new TextBlock{Text=value,Foreground=Ink("F3C38C"),FontFamily=CodeFont.FontFamily,FontSize=15,TextTrimming=TextTrimming.CharacterEllipsis,ToolTip=value});
  if(navigate!=null){row.Cursor=System.Windows.Input.Cursors.Hand;row.MouseLeftButtonDown+=(s,e)=>navigate();}
  panel.Children.Add(row);
 }
 void ResetWatch(){
  UI<StackPanel>("Vars").Children.Clear();UI<StackPanel>("Frames").Children.Clear();
  AddRow("Vars","暂停时显示当前可见变量","8195AF");AddRow("Frames","等待调试会话","8195AF");
 }
 void Points(){
  var panel=UI<StackPanel>("Points");panel.Children.Clear();
  if(current==null)return;
  if(current.Marks.Count==0)AddRow("Points","单击左侧行号添加","8195AF");
  foreach(int n in current.Marks){int line=n;AddRow("Points","●   "+current.Title+"   ·   "+n,"FF948F",current.Conditions.ContainsKey(n)?current.Conditions[n]:null,()=>current.Jump(line));}
 }
 void Toggle(int line){
  if(!current.Marks.Add(line)){current.Marks.Remove(line);current.Conditions.Remove(line);}
  Points();current.Redraw();
  if(running==current&&!paused)State("断点修改将在下次继续时生效");
 }
 void Mark(){Toggle(current.LineOf(current.Box.CaretIndex)+1);}
 void Debug(){if(paused)Resume("continue");else if(running==null)Start("debug");}
 void Resume(string cmd){
  if(process==null||!IsDebug||!paused)return;
  paused=false;Controls();running.FocusLine=0;running.Redraw();
  try{
   byte[] data=utf.GetBytes(json.Serialize(new{cmd=cmd,points=DebugPoints(),watches=watches})+"\n");
   process.StandardInput.BaseStream.Write(data,0,data.Length);
   process.StandardInput.Flush();State("调试中");timeout.Start();
  }catch{Stop();throw;}
 }
 void ShowBuild(){
  if(Directory.Exists(buildFolder))Process.Start(new ProcessStartInfo{FileName=buildFolder,UseShellExecute=true});
 }
 void BuildMenu(){
  var button=UI<Button>("Publish");
  var menu=new ContextMenu{PlacementTarget=button,Placement=System.Windows.Controls.Primitives.PlacementMode.Bottom};
  string[][] options={new[]{"编译字节码     .pxb","compile"},new[]{"自举前端编译   .pxb","pxc"},new[]{"优化字节码     .pxb","opt"},new[]{"WebAssembly    .wasm","wasm"},new[]{"Windows 应用     .exe","window"},new[]{"离线应用       .html","app"},new[]{"多模块项目     project.json","pxproject"}};
  foreach(var item in options){
   var opt=new MenuItem{Header=item[0],Padding=new Thickness(12,7,14,7)};
   var tag=item[1];opt.Click+=(s,e)=>Guard(()=>{if(tag=="window")Designer();else Start(tag);});menu.Items.Add(opt);
  }
  menu.IsOpen=true;
 }
 static string Q(string path){return "\""+path+"\"";}
 void Start(string task,string project=null){
  if(running!=null)return;
  string exe=Path.Combine(home,"pxvm.exe");
  if(!File.Exists(exe))throw new Exception("找不到同目录的 pxvm.exe，请完整解压工具包。");
  string source=current.FileName;
  var build=new[]{"compile","pxc","opt","wasm","app","design","window","pxproject"}.Contains(task);
  if(task=="pxproject"||task=="debug-project"){
   if(docs.Any(d=>d.Dirty))throw new Exception("多模块构建读取已保存的文件，请先保存编辑中的标签。");
   if(project==null){
    var pick=new OpenFileDialog{Filter="Project X|project.json",InitialDirectory=root,Title="选择已锁定的项目清单"};
    if(pick.ShowDialog(win)!=true)return;
    project=pick.FileName;
   }
   source=project;
  }
  string dest=null;
  if(build){
   buildFolder=Path.Combine(source==null?root:Path.GetDirectoryName(source),"build");
   Directory.CreateDirectory(buildFolder);
   string ext=task=="window"?".exe":(task=="app"||task=="design")?".html":task=="wasm"?".wasm":".pxb";
   dest=Path.Combine(buildFolder,Path.GetFileNameWithoutExtension(source??current.Title)+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss-fff")+ext);
  }
  popup.IsOpen=false;
  var doc=current;
  try{
   snapshot=Path.Combine(Path.GetTempPath(),"pxstudio-"+Guid.NewGuid().ToString("N"));
   Directory.CreateDirectory(snapshot);
   if(task=="debug-project")debugRoot=Path.GetDirectoryName(project);
   if(task!="pxproject"&&task!="debug-project"){
    source=Path.Combine(snapshot,"source.px");File.WriteAllText(source,doc.Box.Text,utf);
   }
   string arguments=task+" "+Q(source);
   if(task=="safe"){
    string policy=Path.Combine(snapshot,"policy.json");
    File.WriteAllText(policy,@"{""allow"":[],""revoke"":[],""steps"":500000,""timeoutMs"":4000}",utf);
    arguments+=" "+Q(policy);
   }
   if(task=="design"||task=="window"){
    string design=Path.Combine(snapshot,"layout.json");
    File.WriteAllText(design,json.Serialize(layout),utf);arguments+=" "+Q(design);
   }
   if(build)arguments+=" "+Q(dest);
   var info=new ProcessStartInfo(exe,arguments){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,RedirectStandardInput=true,StandardOutputEncoding=utf,StandardErrorEncoding=utf,WorkingDirectory=home};
   var proc=new Process{StartInfo=info};
   CancelCheck();running=doc;mode=task;process=proc;output=dest;failed=false;
   sessionDocs.Add(doc);doc.Box.IsReadOnly=true;doc.FocusLine=0;doc.Redraw();
   UI<TextBlock>("Mode").Text=doc.Title+"   /   "+task;
   UI<TextBox>("Log").Clear();ResetWatch();Controls();State("执行中");
   Write("›  "+task+"    "+(task=="pxproject"?source:doc.Title));
   proc.OutputDataReceived+=(o,e)=>{if(e.Data!=null)Dispatch(proc,()=>Receive(e.Data));};
   proc.ErrorDataReceived+=(o,e)=>{if(e.Data!=null)Dispatch(proc,()=>Diagnostic(e.Data));};
   if(!proc.Start())throw new Exception("启动失败");
   proc.BeginOutputReadLine();proc.BeginErrorReadLine();
   System.Threading.Tasks.Task.Run(()=>{
    try{proc.WaitForExit();}catch(InvalidOperationException){return;}
    Dispatch(proc,()=>Finish(proc.ExitCode));
   });
   timeout.Stop();timeout.Tick-=OnTimeout;timeout.Tick+=OnTimeout;timeout.Start();
   if(IsDebug){paused=true;Resume(DebugPoints().Count==0?"into":"continue");}
   else proc.StandardInput.Close();
  }catch{Stop();Clean();throw;}
 }
 void OnTimeout(object sender,EventArgs e){Stop();Report("运行超时，已终止任务。");}
 void Dispatch(Process p,Action callback){
  win.Dispatcher.BeginInvoke(new Action(()=>{if(p==process)Guard(callback);}));
 }
 void Diagnostic(string text){
  if(text.StartsWith("windows-job")){Write(text);return;}
  failed=true;Write(text,true);
  var m=Regex.Match(text,@"(?:^| )PX (\d+):(\d+)\s");
  if(m.Success&&mode!="pxproject"&&mode!="debug-project"){
   Select(running);running.FocusLine=int.Parse(m.Groups[1].Value);running.IsError=true;
   running.Jump(running.FocusLine,int.Parse(m.Groups[2].Value));
  }
 }
 #pragma warning disable 0649 // Populated by JavaScriptSerializer
 public class Variable{public string Name,Type,Value;}
 public class Message{
  public string @event,op,file;
  public int line,col,pc,steps;
  public string[] output,stack;
  public Variable[] variables,watches;
 }
 #pragma warning restore 0649
 void Receive(string text){
  if(!IsDebug){Write(text);return;}
  var m=json.Deserialize<Message>(text);
  if(m.output!=null)foreach(string line in m.output)Write(line);
  if(m.@event=="done"){Write("已执行 "+m.steps+" 步");return;}
  if(m.@event!="paused")return;
  if(mode=="debug-project"){
   try{OpenDebugFile(m.file);}catch{Stop();throw;}
  }
  timeout.Stop();paused=true;Select(running);running.FocusLine=m.line;running.IsError=false;running.Jump(m.line,m.col);
  UI<StackPanel>("Vars").Children.Clear();UI<StackPanel>("Frames").Children.Clear();
  if(m.watches!=null)foreach(var w in m.watches)AddRow("Vars","◇ "+w.Name+" · "+w.Type,"BBA5FF",w.Value);
  if(m.variables.Length==0)AddRow("Vars","当前作用域暂无变量");
  foreach(var v in m.variables)AddRow("Vars",v.Name+"   ·   "+v.Type,"83DBCB",v.Value);
  foreach(string f in m.stack.Reverse())AddRow("Frames",f=="@main"?"主程序":f,"CEE0F6");
  Controls();State("暂停    第 "+m.line+" 行   ·   "+m.op+"    /    PC "+m.pc+"    /    "+m.steps+" 步");
 }
 void Clean(){
  if(snapshot==null)return;
  try{
   foreach(string name in new[]{"source.px","policy.json","layout.json"})File.Delete(Path.Combine(snapshot,name));
   Directory.Delete(snapshot,false);
  }catch(IOException){}catch(UnauthorizedAccessException){}
  snapshot=null;
 }
 void Finish(int status){
  var p=process;process=null;timeout.Stop();
  if(running!=null){
   running.Box.IsReadOnly=false;
   if(!running.IsError)running.FocusLine=0;
   running.Redraw();
  }
  foreach(var d in sessionDocs){d.Box.IsReadOnly=false;if(!d.IsError)d.FocusLine=0;d.Redraw();}
  sessionDocs.Clear();debugRoot=null;
  if(status==0&&output!=null)Write("已生成  "+output);
  running=null;paused=false;failed|=status!=0;
  State(failed?"执行失败":"完成");ResetWatch();Controls();Clean();if(p!=null)p.Dispose();
 }
 void Stop(){
  if(process==null)return;
  try{if(!process.HasExited){process.Kill();process.WaitForExit(1200);}}catch(InvalidOperationException){}
  Finish(1);State("已停止");
 }
}
}
