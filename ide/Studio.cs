using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Markup;
using Microsoft.Win32;
using Forms=System.Windows.Forms;

namespace ProjectX {
partial class Studio {
 static readonly string home=AppDomain.CurrentDomain.BaseDirectory;
 static readonly UTF8Encoding utf=new UTF8Encoding(false,true);
 readonly Window win;
 readonly List<Doc> docs=new List<Doc>();
 Doc current;
 string root;
 int counter;
 T UI<T>(string n) where T:FrameworkElement{return (T)win.FindName(n);}
 void Click(string name,Action action){UI<Button>(name).Click+=(s,e)=>Guard(action);}
 void Guard(Action action){
  try{action();}catch(Exception ex){Report(ex.Message);}
 }
 void Report(string msg){State("操作失败");Write(msg,true);}
 void State(string msg){UI<TextBlock>("State").Text=msg;}
 void Write(string s,bool bad=false){
  var log=UI<TextBox>("Log");log.Foreground=Ink(bad?"FF9D96":"C5D9EB");
  log.AppendText(s+"\r\n");log.ScrollToEnd();
 }
 void Position(){
  if(current==null)return;
  var b=current.Box;int i=current.LineOf(b.CaretIndex);if(i<0)return;
  UI<TextBlock>("Position").Text=String.Format("行 {0}    列 {1}",i+1,b.CaretIndex-current.Starts[i]+1);
 }
 void Tabs(){
  var bar=UI<StackPanel>("Tabs");bar.Children.Clear();
  foreach(var d in docs){
   var doc=d;
   var tab=new StackPanel{Orientation=Orientation.Horizontal,Background=Ink(doc==current?"10151F":"192130")};
   var title=new Button{Content=(d.Dirty?"●  ":"")+d.Title,ToolTip=d.FileName??"尚未保存",Foreground=Ink(doc==current?"76E6C5":"A0B3CC"),Padding=new Thickness(13,4,7,4)};
   var close=new Button{Content="×",Padding=new Thickness(7,3,10,4),FontSize=16,ToolTip="关闭标签 Ctrl+W"};
   title.Click+=(s,e)=>Select(doc);close.Click+=(s,e)=>Guard(()=>Close(doc));
   tab.Children.Add(title);tab.Children.Add(close);
   bar.Children.Add(new Border{Child=tab,BorderBrush=Ink(doc==current?"60DFB7":"252D3D"),BorderThickness=new Thickness(0,2,1,0)});
  }
  win.Title=(current==null?"":(current.Dirty?"● ":"")+current.Title+"   /   ")+"Project X Studio 1.9";
 }
 void Select(Doc doc){
  popup.IsOpen=false;current=doc;
  var host=UI<Grid>("Host");host.Children.Clear();host.Children.Add(doc.View);
  Tabs();Points();Position();QueueCheck();
  doc.Box.Focus();doc.Redraw();
  var tab=(FrameworkElement)UI<StackPanel>("Tabs").Children[docs.IndexOf(doc)];
  tab.Dispatcher.BeginInvoke(new Action(()=>tab.BringIntoView()));
 }
 void New(){
  var d=new Doc(this,null,"untitled"+(++counter)+".px","");docs.Add(d);Select(d);
 }
 void Open(string path){
  path=Path.GetFullPath(path);
  var existing=docs.FirstOrDefault(x=>String.Equals(path,x.FileName,StringComparison.OrdinalIgnoreCase));
  if(existing!=null){Select(existing);return;}
  if(!path.EndsWith(".px",StringComparison.OrdinalIgnoreCase))throw new Exception("请选择 .px 源码文件。");
  var info=new FileInfo(path);
  if(info.Length>524288)throw new Exception("单个源文件上限为 512 KiB。");
  string text=Read(path);
  if(text.Split('\n').Any(x=>x.Length>6000))throw new Exception("编辑器单行上限为 6000 个字符。");
  var d=new Doc(this,path,Path.GetFileName(path),text);
  docs.Add(d);Select(d);
 }
 static string Read(string path){return utf.GetString(File.ReadAllBytes(path)).TrimStart('\uFEFF');}
 void Pick(){
  var dialog=new OpenFileDialog{Title="打开 Project X 源码",Filter="Project X|*.px",Multiselect=true,InitialDirectory=root};
  if(dialog.ShowDialog(win)==true)foreach(string f in dialog.FileNames)Open(f);
 }
 bool Save(Doc d,bool copy=false){
  if(d.Box.IsReadOnly)throw new Exception("调试中不能保存当前源码。");
  string path=copy?null:d.FileName;
  if(path==null){
   var dlg=new SaveFileDialog{FileName=d.Title,InitialDirectory=root,DefaultExt=".px",Filter="Project X|*.px",OverwritePrompt=true};
   if(dlg.ShowDialog(win)!=true)return false;
   path=dlg.FileName;
   if(!path.EndsWith(".px",StringComparison.OrdinalIgnoreCase))throw new Exception("请使用 .px 扩展名。");
   if(docs.Any(x=>x!=d&&String.Equals(x.FileName,path,StringComparison.OrdinalIgnoreCase)))throw new Exception("该文件已在其他标签中打开。");
  }else if(!File.Exists(path)||Read(path)!=d.Original){
   throw new Exception("文件已在外部修改或移走，请按 Ctrl+Shift+S 另存为。");
  }
  string temp=Path.Combine(Path.GetDirectoryName(path),".px-"+Guid.NewGuid().ToString("N")+".tmp");
  try{
   File.WriteAllText(temp,d.Box.Text,utf);
   if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
  }finally{if(File.Exists(temp))File.Delete(temp);}
  d.FileName=path;d.Title=Path.GetFileName(path);d.Original=d.Box.Text;
  Tabs();Tree();State("已保存  "+path);return true;
 }
 bool Confirm(Doc d){
  if(!d.Dirty)return true;
  var result=MessageBox.Show(win,"保存 "+d.Title+" 的修改吗？","Project X Studio",MessageBoxButton.YesNoCancel,MessageBoxImage.Question);
  return result==MessageBoxResult.No || result==MessageBoxResult.Yes&&Save(d);
 }
 void Close(Doc d){
  if(d==running||d.Box.IsReadOnly){State("请先停止当前任务");return;}
  if(!Confirm(d))return;
  designs.Remove(d);docs.Remove(d);
  if(docs.Count==0)New();else Select(d==current?docs.Last():current);
 }
 void ChooseFolder(bool create){
  using(var dlg=new Forms.FolderBrowserDialog{SelectedPath=root,Description=create?"请选择父目录。将在其下新建一个独立项目。":"请选择项目目录"}){
   if(dlg.ShowDialog()!=Forms.DialogResult.OK)return;
   if(create){
    string folder=Path.Combine(dlg.SelectedPath,"ProjectX-"+DateTime.Now.ToString("yyyyMMdd-HHmmss"));
    if(Directory.Exists(folder))throw new Exception("项目目录已存在。");
    Directory.CreateDirectory(folder);
    string path=Path.Combine(folder,"main.px");
    using(var w=new StreamWriter(new FileStream(path,FileMode.CreateNew),utf))w.WriteLine("let message = \"你好，Project X！\"\r\nprint(message)");
    root=folder;Tree();Open(path);
   }else{root=dlg.SelectedPath;Tree();}
  }
 }
 void Tree(){
  var files=UI<TreeView>("Files");files.Items.Clear();
  var label=UI<TextBlock>("PathLabel");label.Text=root;label.ToolTip=root;
  var item=Branch(new DirectoryInfo(root));files.Items.Add(item);item.IsExpanded=true;
 }
 TreeViewItem Branch(DirectoryInfo dir){
  var branch=new TreeViewItem{Header=dir.Name,ToolTip=dir.FullName,Foreground=Ink("DFE7F4")};
  branch.Items.Add("…");
  branch.Expanded+=(s,e)=>{
   if(e.OriginalSource!=branch||branch.Items.Count!=1||!(branch.Items[0] is string))return;
   branch.Items.Clear();
   Guard(()=>{
    foreach(var folder in dir.EnumerateDirectories().Where(x=>(x.Attributes&(FileAttributes.Hidden|FileAttributes.ReparsePoint))==0&&!x.Name.StartsWith(".")).OrderBy(x=>x.Name).Take(250))
     branch.Items.Add(Branch(folder));
    foreach(var file in dir.EnumerateFiles().Where(x=>x.Extension.Equals(".px",StringComparison.OrdinalIgnoreCase)).OrderBy(x=>x.Name).Take(500)){
     string p=file.FullName;
     var node=new TreeViewItem{Header="◇   "+file.Name,ToolTip=p,Foreground=Ink("9ADFCF")};
     node.PreviewMouseLeftButtonDown+=(o,ev)=>{ev.Handled=true;node.IsSelected=true;Guard(()=>Open(p));};
     node.KeyDown+=(o,ev)=>{if(ev.Key==Key.Enter)Guard(()=>Open(p));};
     branch.Items.Add(node);
    }
   });
  };
  return branch;
 }
 void Keys(object sender,KeyEventArgs e){
  bool ctrl=Keyboard.Modifiers==ModifierKeys.Control;
  bool shift=Keyboard.Modifiers==ModifierKeys.Shift;
  Action act=null;
  if(ctrl)switch(e.Key){
   case Key.S:act=()=>Save(current);break;
   case Key.O:act=Pick;break;
   case Key.N:act=New;break;
   case Key.W:act=()=>Close(current);break;
   case Key.Tab:act=()=>Select(docs[(docs.IndexOf(current)+1)%docs.Count]);break;
   case Key.K:act=()=>Start("check");break;
   case Key.Enter:act=()=>Start("safe");break;
  }
  if(Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)&&e.Key==Key.S)act=()=>Save(current,true);
  if(e.Key==Key.F1)act=Help;
  if(e.Key==Key.F9)act=shift?(Action)EditCondition:Mark;
  if(e.Key==Key.F12)act=Definition;
  if(e.Key==Key.F5)act=shift?(Action)Stop:Debug;
  if(e.Key==Key.F10)act=()=>Resume("next");
  if(e.Key==Key.F11)act=()=>Resume(shift?"out":"into");
  if(act!=null){e.Handled=true;Guard(act);}
 }
 void Help(){
  MessageBox.Show(win,
   "单文件运行与调试\nCtrl + Enter 运行当前编辑内容。点击行号或按 F9 切换断点，按 F5 开始或继续。F10 跳过，F11 进入，Shift + F11 跳出，Shift + F5 停止。\n\n"+
   "编辑\nCtrl + Space 补全，Ctrl + S 保存，Ctrl + Shift + S 另存为，Ctrl + Tab 切换标签，Ctrl + W 关闭标签。Ctrl + K 检查错误。\n\n"+
   "构建发布\n打开 deviation.px，在界面设计器中生成 EXE 或导出 HTML。生成文件放在源码旁的 build 目录。构建多模块项目请选择 modules 下的 project.json。\n\n"+
   "V1.9 工具\nF12 跳到函数定义。Shift + F9 设置当前行条件。监视 + 设置表达式。项目调试可试 workspace/meter/project.json。选择 curve.px 或 deviation.px 打开界面设计器。AI 代码助手支持手动粘贴或连接 127.0.0.1 本机模型，再手动验证。\n\n"+
   "权限说明\n运行使用无授权 Windows Job。解释与调试只用于可信源码。变量仅显示当前可见值，长内容会截断。","Project X Studio 1.9",MessageBoxButton.OK,MessageBoxImage.Information);
 }
 Studio(string folder){
  using(var x=Assembly.GetExecutingAssembly().GetManifestResourceStream("Studio.xaml"))win=(Window)XamlReader.Load(x);
  root=folder;
  Click("Help",Help);Click("NewFile",New);Click("OpenFile",Pick);Click("Save",()=>Save(current));
  Click("Add",()=>ChooseFolder(true));Click("Folder",()=>ChooseFolder(false));Click("Refresh",Tree);
  Click("Run",()=>Start("safe"));Click("Check",()=>Start("check"));Click("Interpret",()=>Start("interpret"));
  Click("Debug",Debug);Click("Stop",Stop);Click("Mark",Mark);
  Click("Next",()=>Resume("next"));Click("Into",()=>Resume("into"));Click("Out",()=>Resume("out"));
  Click("Clear",()=>UI<TextBox>("Log").Clear());Click("Publish",BuildMenu);Click("ShowBuild",ShowBuild);
  win.PreviewKeyDown+=Keys;
  win.Closing+=(o,e)=>{try{if(!docs.ToList().All(Confirm)){e.Cancel=true;return;}Stop();}catch(Exception ex){Report(ex.Message);e.Cancel=true;}};
  UI<ScrollViewer>("TabScroll").PreviewMouseWheel+=(o,e)=>{var v=(ScrollViewer)o;v.ScrollToHorizontalOffset(v.HorizontalOffset-e.Delta);e.Handled=true;};
  InitTools();Tree();
  if(File.Exists(Path.Combine(root,"main.px")))Open(Path.Combine(root,"main.px"));else New();
  Controls();ResetWatch();State("就绪");
  Write("Project X Studio 1.9    /    本地工作区");
  Write("Ctrl + Enter 运行   ·   点击行号添加断点，按 F5 调试。");
  Write("解释与调试仅用于可信代码。运行按钮使用无输入授权的 Windows Job。");
 }
 [STAThread] static int Main(string[] args){
  bool test=args.Length==2 && args[0]=="--self-test";
  try{
   var app=new Application();
   var studio=new Studio(Path.Combine(home,"workspace"));
   if(test)return studio.SelfTest(args[1]);
   if(args.Length==1)studio.Open(args[0]);
   app.DispatcherUnhandledException+=(o,e)=>{e.Handled=true;studio.Report(e.Exception.Message);};
   app.Run(studio.win);return 0;
  }catch(Exception e){
   if(test){Console.Error.WriteLine(e);return 1;}
   MessageBox.Show(e.Message,"Project X Studio");return 1;
  }
 }
}
}
